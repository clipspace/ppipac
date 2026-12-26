import { randomBytes } from "node:crypto";

import type { SnapchatBridgeConfig } from "../config.js";
import { toPlaywrightCookies } from "../cookies.js";
import { SNAPCHAT_WEB_URL } from "../constants.js";
import {
  BadRequestError,
  BridgeError,
  BridgeUnavailableError,
  LoginRequiredError,
  NotFoundError,
  UnsupportedCapabilityError,
  safeErrorMessage,
} from "../errors.js";
import {
  snapchatMessageEventId,
  snapchatReceiptEventId,
  type LoggerLike,
} from "../events.js";
import { SendIdempotency } from "../send-idempotency.js";
import type { MediaClient } from "../media.js";
import {
  buildMessagePayload,
  classifyMessage,
  parseSnapshot,
  type MessageClassification,
  type RawSnapConversation,
  type RawSnapMessage,
  type SnapSnapshot,
} from "../mapper.js";
import {
  SNAPCHAT_CAPABILITIES,
  type AccountStatus,
  type BridgeEventDataMap,
  type BridgeEventType,
  type ConnectionState,
  type DirectChatRequest,
  type DirectChatResult,
  type DirectoryContact,
  type DirectorySearchRequest,
  type MediaRef,
  type ReadRequest,
  type SendRequest,
  type SendResult,
  type SnapchatCredentials,
  type TypingRequest,
} from "../types.js";
import type { BrowserDriver, SnapBrowserLike, SnapContextLike, SnapPageLike } from "./browser.js";
import { SnapchatObserver, type ObserverMessageContext } from "./observer.js";
import {
  decryptMediaScript,
  sendMediaScript,
  sendTextScript,
  snapshotScript,
} from "./page-scripts.js";
import { isSnapchatLoginUrl, waitForIdentity } from "./probe.js";
import { SendQueue } from "./send-queue.js";

export interface SessionEmitOptions {
  eventId?: string;
  timestamp?: string;
}

export type SessionEmit = <T extends BridgeEventType>(
  type: T,
  data: BridgeEventDataMap[T],
  options?: SessionEmitOptions,
) => boolean | void;

export interface SnapchatWebSessionOptions {
  accountId: string;
  internalBaseUrl: string;
  credentials: SnapchatCredentials;
  config: SnapchatBridgeConfig;
  logger: LoggerLike;
  media: MediaClient;
  driver: BrowserDriver;
  emit: SessionEmit;
}

export interface SessionStopOptions {
  /** Emit `connection: disconnected`; false during process shutdown. */
  reportConnection?: boolean;
}

export interface SnapchatSession {
  start(): Promise<void>;
  stop(options?: SessionStopOptions): Promise<void>;
  logout(): Promise<void>;
  status(): AccountStatus;
  send(request: SendRequest): Promise<SendResult>;
  read(request: ReadRequest): Promise<void>;
  typing(request: TypingRequest): Promise<void>;
  searchDirectory(request: DirectorySearchRequest): Promise<DirectoryContact[]>;
  resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult>;
}

export function disconnectedStatus(
  accountId: string,
  source: "snapchat" | null = null,
): AccountStatus {
  return {
    account_id: accountId,
    source,
    state: "disconnected",
    connected: false,
    remote_account_id: null,
    display_name: null,
    last_error: null,
    capabilities: { ...SNAPCHAT_CAPABILITIES },
    updated_at: new Date().toISOString(),
  };
}

interface DecryptPageResult {
  ok?: unknown;
  reason?: unknown;
  missing?: unknown;
  mediaBase64?: unknown;
  mime?: unknown;
  kind?: unknown;
  bytes?: unknown;
  mergedOverlay?: unknown;
  error?: unknown;
}

interface PendingReceipt {
  timer: ReturnType<typeof setTimeout> | null;
  chatRemoteId: string;
  messageRemoteId: string;
  timestamp: string;
}

interface SendPageResult {
  ok?: unknown;
  reason?: unknown;
  messageId?: unknown;
  confirmed?: unknown;
  error?: unknown;
  detail?: unknown;
}

interface LocalSendFingerprint {
  conversationId: string;
  kind: "text" | "media";
  text: string | null;
  startedAt: number;
  expiresAt: number;
  consumed: boolean;
}

const MAX_TEXT_LENGTH = 65_536;
const SEND_FAILURE_MESSAGE = "Snapchat rejected the message";
const LOCAL_SENT_ID_TTL_MS = 5 * 60 * 1_000;
const LOCAL_FINGERPRINT_TTL_MS = 60_000;
const EMITTED_RECEIPT_TTL_MS = 10 * 60 * 1_000;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function randomSnapMessageId(): string {
  const bytes = randomBytes(8);
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  value &= (1n << 63n) - 1n;
  if (value === 0n) value = 1n;
  return value.toString();
}

export function directoryFromSnapshot(
  snapshot: SnapSnapshot,
  query: string,
  limit: number,
): DirectoryContact[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [];
  const selfId = snapshot.userId;
  const contacts: DirectoryContact[] = [];
  const seen = new Set<string>();
  for (const conversation of snapshot.conversations) {
    const others = conversation.participants.filter((p) => p.id !== selfId);
    const targets =
      others.length > 0
        ? others
        : [{
            id: "",
            name: conversation.title,
            username: "",
          }];
    for (const person of targets) {
      const title =
        others.length === 1
          ? person.name || person.username || conversation.title
          : conversation.title;
      const haystack = [
        title,
        person.name,
        person.username,
        person.id,
        conversation.id,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) continue;
      const dedupeKey = others.length === 1 && person.id !== "" ? person.id : conversation.id;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const contact: DirectoryContact = {
        remote_id: conversation.id,
        title: title.slice(0, 512),
        existing_chat: true,
      };
      if (person.id !== "") contact.user_id = person.id;
      if (person.username !== "") contact.username = person.username;
      contacts.push(contact);
      if (contacts.length >= limit) return contacts;
    }
  }
  return contacts;
}

export class SnapchatWebSession implements SnapchatSession {
  private readonly accountId: string;
  private readonly internalBaseUrl: string;
  private readonly credentials: SnapchatCredentials;
  private readonly config: SnapchatBridgeConfig;
  private readonly logger: LoggerLike;
  private readonly media: MediaClient;
  private readonly driver: BrowserDriver;
  private readonly emit: SessionEmit;
  private readonly sendQueue: SendQueue;
  private readonly sendIdempotency = new SendIdempotency();
  private readonly pendingReceipts = new Set<PendingReceipt>();
  private readonly emittedReceipts = new Map<string, number>();
  private readonly localSentIds = new Map<string, number>();
  private readonly localSendFingerprints: LocalSendFingerprint[] = [];
  private lifecycleEpoch = 0;

  private browser: SnapBrowserLike | null = null;
  private context: SnapContextLike | null = null;
  private page: SnapPageLike | null = null;
  private observer: SnapchatObserver | null = null;

  private state: ConnectionState = "disconnected";
  private remoteUserId: string | null = null;
  private displayName: string | null = null;
  private lastError: string | null = null;
  private lastErrorCode: string | null = null;
  private stopping = false;
  private recovering = false;

  private pageLockTail: Promise<void> = Promise.resolve();

  constructor(options: SnapchatWebSessionOptions) {
    this.accountId = options.accountId;
    this.internalBaseUrl = options.internalBaseUrl;
    this.credentials = options.credentials;
    this.config = options.config;
    this.logger = options.logger;
    this.media = options.media;
    this.driver = options.driver;
    this.emit = options.emit;
    this.sendQueue = new SendQueue({
      minIntervalMs: options.config.snapchatSendMinIntervalMs,
      maxQueue: options.config.snapchatSendQueueLimit,
    });
  }

  status(): AccountStatus {
    const status: AccountStatus = {
      account_id: this.accountId,
      source: "snapchat",
      state: this.state,
      connected: this.state === "connected",
      remote_account_id: this.remoteUserId,
      display_name: this.displayName,
      last_error: this.lastError,
      capabilities: { ...SNAPCHAT_CAPABILITIES },
      updated_at: new Date().toISOString(),
    };
    if (this.lastErrorCode !== null) status.last_error_code = this.lastErrorCode;
    return status;
  }

  async start(): Promise<void> {
    const epoch = ++this.lifecycleEpoch;
    this.stopping = false;
    this.state = "connecting";
    this.lastError = null;
    this.lastErrorCode = null;
    try {
      await this.withPageLock(async () => {
        this.throwIfCancelled(epoch);
        await this.launchPage(epoch);
      });
      this.throwIfCancelled(epoch);
      const observer = this.createObserver();
      this.observer = observer;
      await observer.start();
      if (this.isCancelled(epoch) || observer.isStopped) {
        observer.stop();
        if (this.observer === observer) this.observer = null;
        throw new BridgeUnavailableError("Snapchat Web start was cancelled");
      }
      this.state = "connected";
      this.emitConnection("connected");
      this.logger.info(
        { accountId: this.accountId, remoteUserId: this.remoteUserId },
        "Snapchat Web session connected",
      );
    } catch (error) {
      if (this.isCancelled(epoch)) {
        this.observer?.stop();
        this.observer = null;
        this.state = "disconnected";
        this.lastError = null;
        this.lastErrorCode = null;
        await this.closeBrowser();
        throw new BridgeUnavailableError("Snapchat Web start was cancelled");
      }
      const bridgeError =
        error instanceof BridgeError
          ? error
          : new BridgeUnavailableError("Snapchat Web failed to start");
      this.observer?.stop();
      this.observer = null;
      this.state = "error";
      this.lastError = bridgeError.message;
      this.lastErrorCode =
        bridgeError instanceof LoginRequiredError ? "login_required" : null;
      await this.closeBrowser();
      this.emitConnection("error");
      this.logger.warn(
        {
          accountId: this.accountId,
          error: safeErrorMessage(error),
        },
        "Snapchat Web session start failed",
      );
      throw bridgeError;
    }
  }

  async stop(options: SessionStopOptions = {}): Promise<void> {
    // Invalidate any in-flight start/recovery before waiting on the page lock.
    this.lifecycleEpoch += 1;
    if (
      this.state === "disconnected" &&
      this.page === null &&
      this.browser === null &&
      this.observer === null
    ) {
      this.stopping = true;
      return;
    }
    this.stopping = true;
    // Deliver any local "sent" receipt still waiting on its short delay so a
    // quick stop cannot leave the server's optimistic row pending.
    this.flushPendingReceipts();
    this.observer?.stop();
    this.observer = null;
    await this.withPageLock(async () => {
      await this.closeBrowser();
    });
    this.state = "disconnected";
    this.lastError = null;
    this.lastErrorCode = null;
    if (options.reportConnection !== false) {
      this.emitConnection("disconnected");
    }
  }

  async logout(): Promise<void> {
    await this.stop({ reportConnection: false });
    this.remoteUserId = null;
    this.displayName = null;
  }

  async send(request: SendRequest): Promise<SendResult> {
    return this.sendIdempotency.run(
      request.remote_id,
      request.client_id ?? null,
      () => this.performSend(request),
    );
  }

  private async performSend(request: SendRequest): Promise<SendResult> {
    this.requireConnected();
    if (request.kind === "poll") {
      throw new UnsupportedCapabilityError("Snapchat Web does not support polls");
    }
    if (request.media !== null && request.media !== undefined) {
      return this.sendWithMedia(request);
    }
    if (request.kind !== "text") {
      throw new UnsupportedCapabilityError(
        `Snapchat Web cannot send ${request.kind} messages`,
      );
    }
    if (request.view_once === true) {
      throw new UnsupportedCapabilityError(
        "Snapchat Web cannot send view-once text messages",
      );
    }
    const text = request.text;
    if (typeof text !== "string" || text.length === 0) {
      throw new BadRequestError("text is required");
    }
    if (text.length > MAX_TEXT_LENGTH) {
      throw new BadRequestError("text is too long");
    }
    return this.sendQueue.enqueue(() =>
      this.performSendText(
        request.remote_id,
        text,
        request.reply_to ?? null,
      ),
    );
  }

  private async sendWithMedia(request: SendRequest): Promise<SendResult> {
    const media = request.media;
    if (media === null || media === undefined) {
      throw new BadRequestError("media is required");
    }
    if (request.view_once === true) {
      throw new UnsupportedCapabilityError(
        "Sending view-once snaps is not supported yet",
      );
    }
    const requestedKind = media.kind ?? request.kind;
    if (requestedKind !== "image" && requestedKind !== "video") {
      throw new UnsupportedCapabilityError(
        "Snapchat Web can only send image and video attachments",
      );
    }
    const text =
      typeof request.text === "string" && request.text.trim() !== ""
        ? request.text
        : null;
    return this.sendQueue.enqueue(async () => {
      this.requireConnected();
      const fetched = await this.media.fetchMedia(
        this.internalBaseUrl,
        this.accountId,
        media.id,
      );
      if (fetched.buffer.byteLength === 0) {
        throw new BadRequestError("attachment is empty");
      }
      if (fetched.buffer.byteLength > this.config.maxMediaBytes) {
        throw new UnsupportedCapabilityError(
          "attachment exceeds the Snapchat bridge size limit",
        );
      }
      const declaredMime =
        media.mime_type ?? (fetched.contentType === "application/octet-stream" ? "" : fetched.contentType);
      const mimeType = this.resolveAttachmentMime(
        declaredMime,
        fetched.contentType,
        media.file_name ?? null,
        requestedKind,
      );
      const kind = mimeType.startsWith("video/") ? "video" : "image";
      const fileName = sanitizeFileName(
        media.file_name ?? null,
        kind,
        mimeType,
      );
      const page = this.requirePage();
      const clientToken = randomSnapMessageId();
      const fingerprint = this.rememberLocalSend(request.remote_id, "media", null);
      let raw: unknown;
      try {
        raw = await this.withPageLock(() =>
          this.evaluatePage(page, sendMediaScript(), {
            conversationId: request.remote_id,
            fileName,
            mimeType,
            mediaBase64: fetched.buffer.toString("base64"),
            clientToken,
            resultWaitMs: this.config.snapchatSendCorrelationTimeoutMs,
          }),
        );
      } catch (error) {
        fingerprint.consumed = true;
        this.handleFatalPageError(error);
        throw new BridgeUnavailableError(
          "Snapchat Web page is not available. Restart the account.",
        );
      }
      const result = parseSendPageResult(raw);
      if (!result.ok) {
        fingerprint.consumed = true;
        throw sendFailureToBridgeError(result.reason, "media");
      }
      const sentAt = new Date().toISOString();
      const confirmed = result.confirmed;
      let remoteId = "";
      if (confirmed) {
        fingerprint.consumed = true;
        remoteId = result.messageId || clientToken;
        this.markLocalSentRemote(request.remote_id, remoteId);
        this.scheduleSentReceipt(request.remote_id, remoteId, sentAt);
      } else {
        this.logger.debug(
          { accountId: this.accountId, conversationId: request.remote_id },
          "Snapchat media send unconfirmed; returning local sent marker",
        );
      }
      if (text !== null) {
        // Sending a caption after the attachment is best-effort; a caption
        // failure must not fail the already-delivered media. Preserve the
        // reply target on the caption text (sendMediaMessage has no quote arg).
        try {
          await this.performSendText(
            request.remote_id,
            text,
            request.reply_to ?? null,
          );
        } catch (error) {
          this.logger.warn(
            { accountId: this.accountId, error: safeErrorMessage(error) },
            "Snapchat caption send failed after media",
          );
        }
      }
      return {
        remote_message_id: remoteId,
        timestamp: sentAt,
      };
    });
  }

  private resolveAttachmentMime(
    declared: string,
    fetched: string,
    fileName: string | null,
    expected: string,
  ): string {
    const normalize = (value: string): string =>
      value.split(";")[0]?.trim().toLowerCase() ?? "";
    let mime = normalize(declared);
    if (mime === "" || mime === "application/octet-stream") {
      mime = normalize(fetched);
    }
    if (mime === "" || mime === "application/octet-stream") {
      const lower = (fileName ?? "").toLowerCase();
      if (/\.(jpe?g)$/.test(lower)) mime = "image/jpeg";
      else if (/\.png$/.test(lower)) mime = "image/png";
      else if (/\.gif$/.test(lower)) mime = "image/gif";
      else if (/\.webp$/.test(lower)) mime = "image/webp";
      else if (/\.(mp4|m4v)$/.test(lower)) mime = "video/mp4";
      else if (/\.mov$/.test(lower)) mime = "video/quicktime";
      else if (/\.webm$/.test(lower)) mime = "video/webm";
    }
    if (
      !mime.startsWith("image/") &&
      !mime.startsWith("video/") &&
      mime !== "image/jpg"
    ) {
      throw new UnsupportedCapabilityError(
        "Snapchat Web can only send image and video attachments",
      );
    }
    if (expected === "image" && mime.startsWith("video/")) {
      // Trust the actual media type over a stale attachment kind.
      return mime;
    }
    return mime === "image/jpg" ? "image/jpeg" : mime;
  }

  private async performSendText(
    conversationId: string,
    text: string,
    replyTo: string | null,
  ): Promise<SendResult> {
    this.requireConnected();
    const page = this.requirePage();
    const messageId = randomSnapMessageId();
    const fingerprint = this.rememberLocalSend(conversationId, "text", text);
    let raw: unknown;
    try {
      raw = await this.withPageLock(() =>
        this.evaluatePage(page, sendTextScript(), {
          conversationId,
          text,
          messageId,
          quotedId: replyTo ?? "",
          resultWaitMs: this.config.snapchatSendCorrelationTimeoutMs,
        }),
      );
    } catch (error) {
      fingerprint.consumed = true;
      this.handleFatalPageError(error);
      throw new BridgeUnavailableError(
        "Snapchat Web page is not available. Restart the account.",
      );
    }
    const result = parseSendPageResult(raw);
    if (!result.ok) {
      fingerprint.consumed = true;
      throw sendFailureToBridgeError(result.reason, "message");
    }
    const sentAt = new Date().toISOString();
    if (!result.confirmed) {
      // No result/store-confirmed remote id yet: return an empty remote id so
      // the server settles the optimistic row as locally sent instead of
      // waiting on a receipt that could race an unknown id.
      this.logger.debug(
        { accountId: this.accountId, conversationId },
        "Snapchat text send unconfirmed; returning local sent marker",
      );
      return { remote_message_id: "", timestamp: sentAt };
    }
    fingerprint.consumed = true;
    const remoteId = result.messageId || messageId;
    this.markLocalSentRemote(conversationId, remoteId);
    this.scheduleSentReceipt(conversationId, remoteId, sentAt);
    return {
      remote_message_id: remoteId,
      timestamp: sentAt,
    };
  }

  /**
   * Emit the standard bridge `receipt` event (status `sent`) for our own
   * outbound row. This is a local delivery-status update to ppipac, not a
   * read/view receipt toward the Snapchat recipient. A short delay lets the
   * server store the send response's remote id first; emitted receipts are
   * tracked per (chat, remote id, status) so result + echo cannot duplicate.
   */
  private scheduleSentReceipt(
    chatRemoteId: string,
    messageRemoteId: string,
    timestamp: string,
  ): void {
    if (messageRemoteId === "") return;
    const now = Date.now();
    this.pruneEmittedReceipts(now);
    const key = `${chatRemoteId}\u0000${messageRemoteId}\u0000sent`;
    if (this.emittedReceipts.has(key)) return;
    for (const pending of this.pendingReceipts) {
      if (
        pending.chatRemoteId === chatRemoteId &&
        pending.messageRemoteId === messageRemoteId
      ) {
        return;
      }
    }
    const entry: PendingReceipt = {
      timer: null,
      chatRemoteId,
      messageRemoteId,
      timestamp,
    };
    const delay = this.config.snapchatSentReceiptDelayMs;
    if (delay <= 0) {
      this.emitReceiptNow(entry);
      return;
    }
    entry.timer = setTimeout(() => {
      this.pendingReceipts.delete(entry);
      this.emitReceiptNow(entry);
    }, delay);
    entry.timer.unref?.();
    this.pendingReceipts.add(entry);
  }

  private pruneEmittedReceipts(now: number): void {
    for (const [key, expiresAt] of this.emittedReceipts) {
      if (expiresAt <= now) this.emittedReceipts.delete(key);
    }
  }

  private emitReceiptNow(entry: PendingReceipt): void {
    const now = Date.now();
    this.pruneEmittedReceipts(now);
    const key = `${entry.chatRemoteId}\u0000${entry.messageRemoteId}\u0000sent`;
    if (this.emittedReceipts.has(key)) return;
    this.emittedReceipts.set(key, now + EMITTED_RECEIPT_TTL_MS);
    const receipt = {
      chat_remote_id: entry.chatRemoteId,
      message_remote_ids: [entry.messageRemoteId],
      status: "sent" as const,
      timestamp: entry.timestamp,
    };
    this.emit("receipt", receipt, {
      eventId: snapchatReceiptEventId(
        this.accountId,
        entry.chatRemoteId,
        entry.messageRemoteId,
        "sent",
      ),
      timestamp: entry.timestamp,
    });
  }

  private flushPendingReceipts(): void {
    for (const entry of [...this.pendingReceipts]) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      this.pendingReceipts.delete(entry);
      this.emitReceiptNow(entry);
    }
  }

  private rememberLocalSend(
    conversationId: string,
    kind: "text" | "media",
    text: string | null,
  ): LocalSendFingerprint {
    const now = Date.now();
    this.pruneLocalSendState(now);
    const fingerprint: LocalSendFingerprint = {
      conversationId,
      kind,
      text,
      startedAt: now,
      expiresAt: now + LOCAL_FINGERPRINT_TTL_MS,
      consumed: false,
    };
    this.localSendFingerprints.push(fingerprint);
    if (this.localSendFingerprints.length > 64) {
      this.localSendFingerprints.splice(0, this.localSendFingerprints.length - 64);
    }
    return fingerprint;
  }

  private markLocalSentRemote(conversationId: string, remoteId: string): void {
    if (remoteId === "") return;
    const now = Date.now();
    this.pruneLocalSendState(now);
    this.localSentIds.set(
      `${conversationId}\u0000${remoteId}`,
      now + LOCAL_SENT_ID_TTL_MS,
    );
    while (this.localSentIds.size > 500) {
      const oldest = this.localSentIds.keys().next();
      if (oldest.done === true) return;
      this.localSentIds.delete(oldest.value);
    }
  }

  private pruneLocalSendState(now: number): void {
    for (const [key, expiresAt] of this.localSentIds) {
      if (expiresAt <= now) this.localSentIds.delete(key);
    }
    for (let index = this.localSendFingerprints.length - 1; index >= 0; index -= 1) {
      const fingerprint = this.localSendFingerprints[index];
      if (
        fingerprint === undefined ||
        fingerprint.expiresAt <= now ||
        fingerprint.consumed
      ) {
        this.localSendFingerprints.splice(index, 1);
      }
    }
  }

  /**
   * True only for a store message that corresponds to a local send: either
   * its remote id was returned by our send call, or it matches a short-lived
   * one-shot fingerprint from a send whose id could not be correlated.
   * Self-authored messages from other devices are NOT suppressed.
   */
  private consumeLocalSendEcho(
    conversationId: string,
    message: RawSnapMessage,
  ): boolean {
    const now = Date.now();
    this.pruneLocalSendState(now);
    if (this.localSentIds.has(`${conversationId}\u0000${message.id}`)) {
      return true;
    }
    const match = this.localSendFingerprints.find((fingerprint) => {
      if (
        fingerprint.consumed ||
        fingerprint.conversationId !== conversationId ||
        fingerprint.expiresAt <= now
      ) {
        return false;
      }
      if (
        message.createdAt > 0 &&
        message.createdAt < fingerprint.startedAt - 30_000
      ) {
        return false;
      }
      if (fingerprint.kind === "text") {
        return (
          message.contentType === 2 &&
          message.text.trim() === (fingerprint.text ?? "").trim()
        );
      }
      return message.contentType === 3 || message.hasMedia;
    });
    if (match === undefined) return false;
    match.consumed = true;
    this.markLocalSentRemote(conversationId, message.id);
    return true;
  }

  /** No-op by design: Snapchat Web must never send a read receipt. */
  async read(_request: ReadRequest): Promise<void> {
    return;
  }

  /** No-op: the bridge does not send Snapchat typing indicators. */
  async typing(_request: TypingRequest): Promise<void> {
    return;
  }

  async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectoryContact[]> {
    this.requireConnected();
    const snapshot = await this.readSnapshot();
    return directoryFromSnapshot(snapshot, request.q, request.limit);
  }

  async resolveDirectChat(
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    this.requireConnected();
    const snapshot = await this.readSnapshot();
    const selfId = snapshot.userId;
    let match: RawSnapConversation | null = null;
    if (request.remote_id !== undefined) {
      match =
        snapshot.conversations.find((conv) => conv.id === request.remote_id) ??
        null;
    }
    if (match === null && request.user_id !== undefined) {
      match =
        snapshot.conversations.find((conv) =>
          conv.participants.some(
            (p) => p.id === request.user_id && p.id !== selfId,
          ),
        ) ?? null;
    }
    if (match === null && request.username !== undefined) {
      const wanted = request.username.toLowerCase();
      match =
        snapshot.conversations.find((conv) =>
          conv.participants.some(
            (p) => p.id !== selfId && p.username.toLowerCase() === wanted,
          ),
        ) ?? null;
    }
    if (match === null) {
      throw new NotFoundError(
        "No existing Snapchat conversation found for this person. Start the chat in Snapchat first.",
      );
    }
    const others = match.participants.filter((p) => p.id !== selfId);
    const single = others.length === 1 ? others[0] : undefined;
    const chat: DirectChatResult["chat"] = {
      remote_id: match.id,
      title: (match.title || single?.name || "Snapchat").slice(0, 512),
    };
    if (single !== undefined && single.username !== "") {
      chat.username = single.username;
    }
    return { chat, created: false };
  }

  private emitConnection(state: ConnectionState): void {
    const data: BridgeEventDataMap["connection"] = {
      state,
      remote_account_id: this.remoteUserId,
      display_name: this.displayName,
      capabilities: { ...SNAPCHAT_CAPABILITIES },
      last_error: this.lastError,
      last_error_code: this.lastErrorCode,
    };
    this.emit("connection", data);
  }

  private emitMessage(
    conversation: RawSnapConversation,
    message: RawSnapMessage,
    data: BridgeEventDataMap["message"],
  ): void {
    const accepted = this.emit("message", data, {
      eventId: snapchatMessageEventId(
        this.accountId,
        conversation.id,
        message.id,
      ),
    });
    if (accepted === false) {
      throw new BridgeUnavailableError(
        "Snapchat bridge event queue rejected the message; retrying later",
      );
    }
  }

  private createObserver(): SnapchatObserver {
    return new SnapchatObserver({
      poll: () => this.readSnapshot(),
      onMessage: (context) => this.handleSnapshotMessage(context),
      onPollError: (error) => this.handlePollError(error),
      pollIntervalMs: this.config.snapchatPollIntervalMs,
      logger: this.logger,
    });
  }

  private async readSnapshot(): Promise<SnapSnapshot> {
    const page = this.requirePage();
    return this.withPageLock(async () => {
      const raw = await this.evaluatePage(page, snapshotScript(200));
      const snapshot = parseSnapshot(raw);
      if (!snapshot.ok) {
        if (snapshot.reason === "unauthenticated") {
          throw new LoginRequiredError();
        }
        throw new BridgeUnavailableError(
          `Snapchat Web snapshot failed (${snapshot.reason || "unknown"})`,
        );
      }
      return snapshot;
    });
  }

  private async handleSnapshotMessage(
    context: ObserverMessageContext,
  ): Promise<void> {
    if (this.stopping || this.state !== "connected") return;
    const { conversation, message, snapshot } = context;
    const selfId = snapshot.userId || this.remoteUserId || "";
    const isSelf = selfId !== "" && message.senderId === selfId;
    // Suppress ONLY the store echo of a message this session just sent (the
    // server row + local `sent` receipt already represent it). Self-authored
    // messages from other devices still emit as standard outgoing events.
    if (isSelf && this.consumeLocalSendEcho(conversation.id, message)) {
      return;
    }
    const effectiveMessage =
      isSelf && message.senderName === "" && this.displayName !== null
        ? { ...message, senderName: this.displayName }
        : message;
    const classification = classifyMessage(effectiveMessage);
    const now = Date.now();
    const historical =
      !isSelf &&
      effectiveMessage.createdAt > 0 &&
      now - effectiveMessage.createdAt > 10 * 60 * 1_000;
    const status = isSelf ? "sent" : null;
    const directionMetadata = { from_me: isSelf };

    if (classification.action === "text") {
      const payload = buildMessagePayload({
        conversation,
        message: effectiveMessage,
        selfId,
        kind: classification.kind,
        text: classification.text,
        media: null,
        viewOnce: classification.viewOnce,
        historical,
        status,
        extraMetadata: {
          ...directionMetadata,
          ...(classification.placeholder
            ? {
                placeholder: true,
                ...(classification.placeholderReason === null
                  ? {}
                  : { reason: classification.placeholderReason }),
              }
            : {}),
        },
      });
      this.emitMessage(conversation, effectiveMessage, payload);
      return;
    }

    const resolved = await this.resolveInboundMedia(
      conversation.id,
      effectiveMessage.id,
      classification,
    );
    if (this.stopping || this.state !== "connected") return;
    if (resolved.ok) {
      const payload = buildMessagePayload({
        conversation,
        message: effectiveMessage,
        selfId,
        kind: resolved.kind,
        text: null,
        media: resolved.media,
        viewOnce: classification.viewOnce,
        historical,
        status,
        extraMetadata: {
          ...directionMetadata,
          decrypted: true,
          ...(resolved.mergedOverlay ? { merged_overlay: true } : {}),
        },
      });
      this.emitMessage(conversation, effectiveMessage, payload);
      return;
    }

    const payload = buildMessagePayload({
      conversation,
      message: effectiveMessage,
      selfId,
      kind: "text",
      text: classification.placeholderText,
      media: null,
      viewOnce: classification.viewOnce,
      historical,
      status,
      extraMetadata: {
        ...directionMetadata,
        placeholder: true,
        reason: resolved.reason,
      },
    });
    this.emitMessage(conversation, effectiveMessage, payload);
  }

  private async resolveInboundMedia(
    conversationId: string,
    messageId: string,
    classification: Extract<MessageClassification, { action: "media" }>,
  ): Promise<
    | { ok: true; kind: "image" | "video"; media: MediaRef; mergedOverlay: boolean }
    | { ok: false; reason: string }
  > {
    if (this.page === null) return { ok: false, reason: "page_unavailable" };
    const page = this.page;
    let raw: unknown;
    try {
      raw = await this.withPageLock(() =>
        this.evaluatePage(page, decryptMediaScript(), {
          conversationId,
          messageId,
          maxBytes: this.config.maxMediaBytes,
        }),
      );
    } catch (error) {
      this.handleFatalPageError(error);
      return { ok: false, reason: "page_error" };
    }
    const result = parseDecryptPageResult(raw);
    if (!result.ok) {
      this.logger.debug(
        {
          accountId: this.accountId,
          conversationId,
          messageId,
          reason: result.reason,
        },
        "Snapchat media decrypt unavailable; emitting placeholder",
      );
      return { ok: false, reason: result.reason };
    }
    const maxBase64Chars = Math.ceil(this.config.maxMediaBytes / 3) * 4 + 8;
    if (
      result.bytes > this.config.maxMediaBytes ||
      result.mediaBase64.length > maxBase64Chars
    ) {
      return { ok: false, reason: "too_large" };
    }
    let buffer: Buffer;
    try {
      buffer = Buffer.from(result.mediaBase64, "base64");
    } catch {
      return { ok: false, reason: "invalid_media" };
    }
    if (buffer.byteLength === 0) return { ok: false, reason: "invalid_media" };
    if (result.bytes > 0 && buffer.byteLength !== result.bytes) {
      return { ok: false, reason: "invalid_media" };
    }
    if (buffer.byteLength > this.config.maxMediaBytes) {
      return { ok: false, reason: "too_large" };
    }
    const kind: "image" | "video" = result.kind === "video" ? "video" : "image";
    const mimeType =
      result.mime.startsWith("video/") || result.mime.startsWith("image/")
        ? result.mime
        : kind === "video"
          ? "video/mp4"
          : "image/jpeg";
    const extension = extensionForMime(mimeType, kind);
    const uploadInput = {
      buffer,
      kind,
      mimeType,
      fileName: `${kind}-${messageId}.${extension}`,
      viewOnce: classification.viewOnce,
    } as const;
    const retries = this.config.snapchatMediaUploadRetries;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const media = await this.media.uploadMedia(
          this.internalBaseUrl,
          this.accountId,
          uploadInput,
        );
        return { ok: true, kind, media, mergedOverlay: result.mergedOverlay };
      } catch (error) {
        const retryable = isTransientUploadError(error);
        if (attempt < retries && retryable) {
          this.logger.debug(
            {
              accountId: this.accountId,
              conversationId,
              messageId,
              attempt: attempt + 1,
              error: safeErrorMessage(error),
            },
            "transient Snapchat inbound media upload failure; retrying",
          );
          await delay(this.config.snapchatMediaUploadRetryDelayMs * 2 ** attempt);
          if (this.stopping || this.state !== "connected") {
            return { ok: false, reason: "media_upload_failed" };
          }
          continue;
        }
        this.logger.warn(
          {
            accountId: this.accountId,
            conversationId,
            messageId,
            attempts: attempt + 1,
            error: safeErrorMessage(error),
          },
          "Snapchat inbound media upload to server failed",
        );
        return { ok: false, reason: "media_upload_failed" };
      }
    }
    return { ok: false, reason: "media_upload_failed" };
  }

  private handlePollError(error: unknown): void {
    if (this.stopping || this.state !== "connected" || this.recovering) return;
    if (error instanceof LoginRequiredError) {
      this.failSession("Snapchat Web session is no longer signed in. Sign in again.", "login_required");
      return;
    }
    if (isFatalPageError(error)) {
      void this.recover();
    }
  }

  private handleFatalPageError(error: unknown): void {
    if (this.stopping || this.state !== "connected" || this.recovering) return;
    if (isFatalPageError(error)) {
      void this.recover();
    }
  }

  private failSession(message: string, code: string | null): void {
    this.state = "error";
    this.lastError = message;
    this.lastErrorCode = code;
    this.observer?.stop();
    // Never leave a headless Chromium running behind an errored status.
    void this.closeBrowser();
    this.emitConnection("error");
  }

  private isCancelled(epoch: number): boolean {
    return this.stopping || this.lifecycleEpoch !== epoch;
  }

  private throwIfCancelled(epoch: number): void {
    if (this.isCancelled(epoch)) {
      throw new BridgeUnavailableError("Snapchat Web start was cancelled");
    }
  }

  /**
   * Recreate the browser context/page after a crash or closed target. The
   * observer (and its seen-message set) survives, so no message is replayed.
   */
  private async recover(): Promise<void> {
    if (this.recovering || this.stopping || this.state !== "connected") return;
    this.recovering = true;
    const epoch = ++this.lifecycleEpoch;
    this.logger.warn({ accountId: this.accountId }, "Snapchat Web page crashed; restarting");
    try {
      await this.withPageLock(async () => {
        if (this.isCancelled(epoch)) {
          await this.closeBrowser();
          return;
        }
        await this.closeBrowser();
        this.state = "connecting";
        await this.launchPage(epoch);
        if (this.isCancelled(epoch)) {
          // stop() raced with us while blocked on the page lock.
          await this.closeBrowser();
        }
      });
      if (this.isCancelled(epoch) || this.page === null) return;
      this.state = "connected";
      this.lastError = null;
      this.lastErrorCode = null;
      this.emitConnection("connected");
      this.logger.info({ accountId: this.accountId }, "Snapchat Web page recovered");
    } catch (error) {
      await this.closeBrowser();
      if (this.isCancelled(epoch)) return;
      const bridgeError =
        error instanceof BridgeError
          ? error
          : new BridgeUnavailableError("Snapchat Web recovery failed");
      this.failSession(
        bridgeError.message,
        bridgeError instanceof LoginRequiredError ? "login_required" : null,
      );
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "Snapchat Web page recovery failed",
      );
    } finally {
      this.recovering = false;
    }
  }

  private async launchPage(epoch: number): Promise<void> {
    this.throwIfCancelled(epoch);
    this.browser = await this.driver.launch({
      headless: true,
      timeout: this.config.snapchatLaunchTimeoutMs,
      ...(this.config.chromiumExecutablePath === ""
        ? {}
        : { executablePath: this.config.chromiumExecutablePath }),
    });
    this.throwIfCancelled(epoch);
    this.context = await this.browser.newContext({
      userAgent: this.credentials.user_agent,
    });
    this.throwIfCancelled(epoch);
    await this.context.addCookies(toPlaywrightCookies(this.credentials.cookies));
    this.throwIfCancelled(epoch);
    this.page = await this.context.newPage();
    this.throwIfCancelled(epoch);
    await this.page.goto(SNAPCHAT_WEB_URL, {
      waitUntil: "domcontentloaded",
      timeout: this.config.snapchatNavigationTimeoutMs,
    });
    this.throwIfCancelled(epoch);
    if (isSnapchatLoginUrl(this.page.url())) {
      throw new LoginRequiredError();
    }
    const { probe, loginRedirect } = await waitForIdentity(this.page, {
      timeoutMs: this.config.snapchatStartTimeoutMs,
      intervalMs: 500,
      isLoginUrl: isSnapchatLoginUrl,
      isCancelled: () => this.isCancelled(epoch),
    });
    this.throwIfCancelled(epoch);
    if (!probe.ok || !probe.authenticated || loginRedirect) {
      if (!probe.ok) {
        throw new BridgeUnavailableError(
          `Snapchat Web app did not load (${probe.reason}). Snapchat may have changed its bundle.`,
        );
      }
      throw new LoginRequiredError();
    }
    if (!probe.helperStatus.ok && probe.helperStatus.missing.length > 0) {
      this.logger.warn(
        {
          accountId: this.accountId,
          missing: probe.helperStatus.missing,
        },
        "Snapchat Web media helpers were not found; Snapchat bundle may have changed",
      );
    }
    this.remoteUserId = probe.userId;
    this.displayName = probe.displayName || probe.username || null;
  }

  private async closeBrowser(): Promise<void> {
    const page = this.page;
    const context = this.context;
    const browser = this.browser;
    this.page = null;
    this.context = null;
    this.browser = null;
    try {
      await page?.close();
    } catch {
      // ignore
    }
    try {
      await context?.close();
    } catch {
      // ignore
    }
    try {
      await browser?.close();
    } catch {
      // ignore
    }
  }

  private requireConnected(): void {
    if (this.state !== "connected") {
      throw new NotFoundError("Snapchat account is not active");
    }
  }

  private requirePage(): SnapPageLike {
    if (this.page === null) {
      throw new LoginRequiredError();
    }
    return this.page;
  }

  /** Run a bounded page script so a hung helper cannot pin the page lock. */
  private async evaluatePage<T>(
    page: SnapPageLike,
    script: string,
    arg?: unknown,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Snapchat page helper timeout"));
      }, this.config.snapchatHelperTimeoutMs);
      timer.unref?.();
    });
    try {
      return await Promise.race([page.evaluate<T>(script, arg), timeout]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  private withPageLock<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.pageLockTail;
    let release!: () => void;
    this.pageLockTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (async () => {
      await previous;
      try {
        return await task();
      } finally {
        release();
      }
    })();
  }
}

function parseDecryptPageResult(value: unknown): {
  ok: boolean;
  reason: string;
  missing: string[];
  mediaBase64: string;
  mime: string;
  kind: string;
  bytes: number;
  mergedOverlay: boolean;
} {
  const record = asRecord(value) as DecryptPageResult;
  const missing = Array.isArray(record.missing)
    ? record.missing.filter((item): item is string => typeof item === "string")
    : [];
  return {
    ok: record.ok === true,
    reason: stringOrEmpty(record.reason) || (record.ok === true ? "ok" : "unknown"),
    missing,
    mediaBase64: stringOrEmpty(record.mediaBase64),
    mime: stringOrEmpty(record.mime),
    kind: stringOrEmpty(record.kind),
    bytes:
      typeof record.bytes === "number" &&
      Number.isFinite(record.bytes) &&
      record.bytes >= 0
        ? record.bytes
        : 0,
    mergedOverlay: record.mergedOverlay === true,
  };
}

function parseSendPageResult(value: unknown): {
  ok: boolean;
  reason: string;
  messageId: string;
  confirmed: boolean;
} {
  const record = asRecord(value) as SendPageResult;
  const messageId = stringOrEmpty(record.messageId);
  return {
    ok: record.ok === true,
    reason: stringOrEmpty(record.reason) || (record.ok === true ? "ok" : "unknown"),
    messageId,
    confirmed:
      record.confirmed === undefined
        ? messageId !== ""
        : record.confirmed === true,
  };
}

function sendFailureToBridgeError(reason: string, target: "message" | "media"): BridgeError {
  switch (reason) {
    case "store_missing":
    case "not_snapchat":
    case "store_error":
      return new BridgeUnavailableError(
        "Snapchat Web page is not ready. Restart the account.",
      );
    case "conversation_not_found":
      return new NotFoundError(
        "Snapchat conversation is not loaded in the web app.",
      );
    case "send_text_unavailable":
      return new BridgeUnavailableError(
        "Snapchat sendTextMessage helper is unavailable; Snapchat bundle may have changed.",
      );
    case "send_media_unavailable":
      return new BridgeUnavailableError(
        "Snapchat sendMediaMessage helper is unavailable; Snapchat bundle may have changed.",
      );
    case "send_failed":
      return new BridgeUnavailableError(SEND_FAILURE_MESSAGE);
    case "invalid_quote":
      return new BridgeUnavailableError(
        "Snapchat quote reply needs a numeric remote message id.",
      );
    default:
      return new BridgeUnavailableError(
        `Snapchat could not send the ${target} (${reason || "unknown"}).`,
      );
  }
}

function isTransientUploadError(error: unknown): boolean {
  return (
    error instanceof BridgeError &&
    (error.code === "bridge_unavailable" || error.code === "rate_limited")
  );
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function extensionForMime(mime: string, kind: "image" | "video"): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    case "video/quicktime":
      return "mov";
    default:
      return kind === "video" ? "mp4" : "jpg";
  }
}

function sanitizeFileName(
  raw: string | null,
  kind: "image" | "video",
  mime: string,
): string {
  const fallback = `${kind}-${Date.now()}.${extensionForMime(mime, kind)}`;
  if (raw === null) return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f/\\]+/g, "_")
    .trim()
    .slice(0, 180);
  return cleaned === "" ? fallback : cleaned;
}

function isFatalPageError(error: unknown): boolean {
  if (error instanceof LoginRequiredError) return true;
  const message =
    error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /target.*closed|page crashed|browser.*disconnect|context.*closed|execution context was destroyed|target closed|navigation|helper timeout/i.test(
    message,
  );
}
