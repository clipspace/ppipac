import { randomUUID } from "node:crypto";

import type { LoggerLike } from "../events.js";
import {
  BadRequestError,
  BridgeUnavailableError,
  InvalidRequestError,
  NotFoundError,
  UnsupportedCapabilityError,
  safeErrorMessage,
} from "../errors.js";
import {
  emptyPoll,
  normalizePollInput,
  pollWithTotals,
} from "../polls.js";
import {
  PAIRING_CODE_TTL_MS,
  digitsOnlyPhone,
  effectivePairingState,
  idlePairingState,
  pairingCodeExpired,
  type PairingState,
} from "./pairing.js";
import { SendIdempotency } from "../send-idempotency.js";
import type { BackfillReport } from "./media-backfill.js";
import type {
  BridgeEventPayload,
  BridgeMessage,
  BridgePoll,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  GroupDescriptionRequest,
  GroupEventData,
  GroupLeaveRequest,
  GroupParticipantsRequest,
  GroupSettingsRequest,
  GroupSubjectRequest,
  MediaRef,
  MessageEventData,
  MuteRequest,
  MuteResult,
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
  RefreshPairingOptions,
  SessionContext,
  StartSessionOptions,
  WhatsAppAdapter,
  WhatsAppSession,
} from "./adapter.js";
import { chatKindFromJid, nowRfc3339 } from "./normalize.js";
import { planMute } from "./mute.js";
import {
  normalizeQuoteJid,
  normalizeQuoteParticipant,
  normalizeQuoteStanzaId,
  normalizeReplySnapshot,
  readRequestReplyContext,
  snapshotToBridgeQuotedSnapshot,
} from "./quote-context.js";

/** How long the fake adapter pretends to take to pair. */
const CONNECT_DELAY_MS = 1_000;
/** How long before the fake adapter echoes a sent message back. */
const ECHO_DELAY_MS = 300;
const MOCK_PHONE_NUMBER = "+15550000000";

/**
 * In-process stand-in for Baileys, enabled with `MOCK_WHATSAPP=1`.
 *
 * It emits a QR event, connects after roughly a second, and echoes sent
 * messages back as incoming events. This exercises the HTTP routes, event
 * delivery, reconnect bookkeeping, and credentials flow without a phone.
 */
export class MockWhatsAppAdapter implements WhatsAppAdapter {
  readonly name = "mock";

  createSession(context: SessionContext): WhatsAppSession {
    return new MockSession(context);
  }
}

export { MockWhatsAppAdapter as MockAdapter };

class MockSession implements WhatsAppSession {
  private readonly logger: LoggerLike;
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly sendIdempotency = new SendIdempotency();
  private statusValue: WhatsAppStatus = {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    last_error_code: null,
    updated_at: nowRfc3339(),
  };
  private running = false;
  private statusSequence = 0;
  private pairingStateValue: PairingState = idlePairingState();
  private pairingExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  private pairingCodeCounter = 0;

  constructor(private readonly context: SessionContext) {
    this.logger =
      context.logger.child?.({ module: "mock-whatsapp" }) ?? context.logger;
  }

  status(): WhatsAppStatus {
    return { ...this.statusValue };
  }

  pairingState(): PairingState {
    return effectivePairingState({ ...this.pairingStateValue });
  }

  async start(options: StartSessionOptions = {}): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.clearTimers();
    this.pairingCodeCounter = 0;

    this.setStatus({
      state: "pairing",
      phone_number: null,
      last_error: null,
    });

    const phone = options.phoneNumber?.replace(/\D/g, "") ?? "";
    if (phone !== "") {
      this.issueMockCode(phone);
      return;
    }
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    this.updatePairingState({
      ...idlePairingState(),
      phase: "qr_ready",
      expires_at: expiresAt,
      can_refresh: true,
    });
    const qr: QrEventData = {
      qr: `mock-whatsapp-qr-${this.context.userId}`,
      expires_at: expiresAt,
    };
    try {
      this.context.callbacks.onQr(qr);
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit QR",
      );
    }

    this.later(() => {
      if (!this.running) return;
      this.updatePairingState(idlePairingState());
      this.setStatus({
        state: "connected",
        phone_number: MOCK_PHONE_NUMBER,
        last_error: null,
      });
    }, CONNECT_DELAY_MS);
  }

  async refreshPairing(
    options: RefreshPairingOptions = {},
  ): Promise<PairingState> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp pairing socket is not active", 503);
    }
    if (this.statusValue.state === "connected") {
      throw new BadRequestError(
        "This WhatsApp account is already linked. Unlink it or request replacement pairing to link a new phone.",
      );
    }
    const phone =
      digitsOnlyPhone(options.phoneNumber) ??
      digitsOnlyPhone(this.pairingStateValue.phone_number);
    if (phone === null) {
      throw new BadRequestError("no phone number is waiting for a pairing code");
    }
    this.issueMockCode(phone);
    return this.pairingState();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.clearPairingExpiryTimer();
    this.clearTimers();
    this.updatePairingState(idlePairingState());
    this.setStatus({
      state: "disconnected",
      phone_number: null,
      last_error: null,
    });
  }

  async logout(): Promise<void> {
    await this.stop();
  }

  private issueMockCode(phoneDigits: string): void {
    this.clearPairingExpiryTimer();
    this.pairingCodeCounter += 1;
    const code =
      this.pairingCodeCounter === 1
        ? "MOCK2345"
        : `MOCK${String(2345 + this.pairingCodeCounter - 1).padStart(4, "0")}`;
    const issuedAtMs = Date.now();
    const issuedAt = new Date(issuedAtMs).toISOString();
    const expiresAt = new Date(issuedAtMs + PAIRING_CODE_TTL_MS).toISOString();
    const phoneNumber = `+${phoneDigits}`;
    this.updatePairingState({
      ...idlePairingState(issuedAtMs),
      phase: "code_ready",
      code,
      phone_number: phoneNumber,
      issued_at: issuedAt,
      expires_at: expiresAt,
      can_refresh: true,
    });
    try {
      this.context.callbacks.onPairingCode({
        code,
        phone_number: phoneNumber,
        expires_at: expiresAt,
        issued_at: issuedAt,
      });
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit a pairing code",
      );
    }
    this.setStatus({
      state: "pairing",
      phone_number: phoneNumber,
      last_error: null,
    });
    const timer = setTimeout(() => {
      if (this.pairingExpiryTimer === timer) this.pairingExpiryTimer = null;
      if (
        !this.running ||
        this.pairingStateValue.phase !== "code_ready" ||
        this.pairingStateValue.expires_at !== expiresAt
      ) {
        return;
      }
      const failure = pairingCodeExpired();
      this.updatePairingState({
        ...this.pairingStateValue,
        phase: "expired",
        code: null,
        last_error: failure.message,
        last_error_code: failure.code,
        can_refresh: this.running,
        updated_at: nowRfc3339(),
      });
      this.setStatus({
        state: "pairing",
        phone_number: phoneNumber,
        last_error: failure.message,
        last_error_code: failure.code,
      });
    }, PAIRING_CODE_TTL_MS);
    timer.unref?.();
    this.pairingExpiryTimer = timer;
  }

  private updatePairingState(next: PairingState): void {
    this.pairingStateValue = { ...next };
    try {
      this.context.callbacks.onPairingState?.({ ...next });
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit pairing state",
      );
    }
  }

  private clearPairingExpiryTimer(): void {
    if (this.pairingExpiryTimer === null) return;
    clearTimeout(this.pairingExpiryTimer);
    this.pairingExpiryTimer = null;
  }

  async send(request: SendRequest): Promise<SendResult> {
    return this.sendIdempotency.run(
      request.remote_id,
      request.client_id ?? null,
      () => this.performSend(request),
    );
  }

  private async performSend(request: SendRequest): Promise<SendResult> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    if (request.poll !== null) {
      return this.sendPoll(request);
    }
    if (request.text === null && request.media === null) {
      throw new BadRequestError("text or media is required");
    }
    // Validate explicit cross-chat quote fields on the send path so invalid
    // payloads fail fast with 400 like the Baileys adapter.
    validateMockQuoteContext(request);

    const remoteMessageId = `mock-${randomUUID()}`;
    // The echo simulates an inbound message, so it must not reuse the sender's
    // remote id: the server deduplicates messages by (chat, remote_id).
    const echoMessageId = `mock-echo-${randomUUID()}`;
    const timestamp = nowRfc3339();

    this.later(() => {
      if (!this.running) return;
      this.emit({
        type: "message",
        data: buildEcho(request, echoMessageId, timestamp),
      });
    }, ECHO_DELAY_MS);

    return { remote_message_id: remoteMessageId, timestamp };
  }

  /**
   * Simulate a native poll plus one ballot from a fake WhatsApp user. The
   * mock never votes as the linked account; `vote` stays unsupported.
   */
  private sendPoll(request: SendRequest): SendResult {
    if (request.poll === null) {
      throw new BadRequestError("poll is required");
    }
    if (request.media !== null) {
      throw new BadRequestError("poll and media cannot be combined");
    }
    validateMockQuoteContext(request);
    const remoteMessageId = `mock-poll-${randomUUID()}`;
    const input = normalizePollInput(request.poll, remoteMessageId);
    const poll = emptyPoll(input, { id: input.id, native: true });
    const chatId = request.remote_id;
    const timestamp = nowRfc3339();

    this.later(() => {
      if (!this.running) return;
      this.emit({
        type: "message",
        data: buildPollEcho(request, poll, remoteMessageId, timestamp),
      });
    }, ECHO_DELAY_MS);

    this.later(() => {
      if (!this.running) return;
      const totals = poll.options.map((option, index) => ({
        option_id: option.id,
        count: index === 0 ? 1 : 0,
      }));
      this.emit({
        type: "poll_update",
        data: {
          chat_remote_id: chatId,
          message_remote_id: remoteMessageId,
          poll: pollWithTotals(poll, totals),
        },
      });
    }, ECHO_DELAY_MS * 3);

    return {
      remote_message_id: remoteMessageId,
      timestamp,
      poll,
    };
  }

  async react(request: ReactRequest): Promise<void> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    const remove = request.remove === true;
    // Mirror Baileys: a removal is sent as an empty reaction text, so the
    // server clears this sender's reaction instead of matching one emoji.
    const emoji = remove ? "" : request.emoji;
    this.later(() => {
      if (!this.running) return;
      this.emit({
        type: "reaction",
        data: {
          chat_remote_id: request.remote_id,
          message_remote_id: request.message_remote_id,
          emoji,
          sender_remote_id: MOCK_PHONE_NUMBER,
          timestamp: nowRfc3339(),
          from_me: true,
          ...(remove ? { remove: true } : {}),
        },
      });
    }, ECHO_DELAY_MS);
  }

  async pin(request: PinRequest): Promise<void> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    const pinnedAt = nowRfc3339();
    const duration =
      request.pinned ? (request.duration_seconds ?? 86400 * 7) : undefined;
    const expiresAt =
      duration === undefined
        ? null
        : new Date(Date.parse(pinnedAt) + duration * 1000).toISOString();
    this.later(() => {
      if (!this.running) return;
      this.emit({
        type: "message_pin",
        data: {
          chat_remote_id: request.remote_id,
          message_remote_id: request.message_remote_id,
          pinned: request.pinned,
          pinned_at: pinnedAt,
          ...(duration === undefined ? {} : { duration_seconds: duration }),
          expires_at: expiresAt,
          from_me: true,
        },
      });
    }, ECHO_DELAY_MS);
  }

  async vote(_request: VoteRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "WhatsApp does not allow the linked device to vote in native polls",
    );
  }

  async closePoll(_request: PollCloseRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "WhatsApp does not expose closing a native poll to linked devices",
    );
  }

  async profilePicture(_remoteId: string): Promise<string | null> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    return null;
  }

  async searchDirectory(
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    const mockJid = `${MOCK_PHONE_NUMBER.replace(/\D/g, "")}@s.whatsapp.net`;
    const contacts: DirectoryContact[] = [
      {
        remote_id: mockJid,
        user_id: mockJid,
        title: "Mock contact",
        username: "mock",
        phone: MOCK_PHONE_NUMBER,
        existing_chat: true,
      },
    ];
    const needle = query.trim().toLowerCase();
    if (needle === "") return contacts.slice(0, limit);
    const bare = needle.startsWith("@") ? needle.slice(1) : needle;
    if (bare === "") return [];
    const digits = needle.replace(/\D/g, "");
    return contacts
      .filter(
        (contact) =>
          contact.title.toLowerCase().includes(needle) ||
          (contact.username ?? "").toLowerCase().includes(bare) ||
          contact.remote_id.toLowerCase().includes(needle) ||
          (digits.length >= 2 &&
            (contact.phone ?? "").replace(/\D/g, "").includes(digits)),
      )
      .slice(0, limit);
  }

  async resolveDirectChat(
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    const remoteId =
      request.remote_id?.trim() ?? request.user_id?.trim() ?? "";
    const phone = request.phone?.trim() ?? "";
    const username = request.username?.trim() ?? "";
    if (remoteId !== "") {
      const id = mockParseDirectId(remoteId);
      if (id === null) {
        throw new InvalidRequestError(
          "remote_id/user_id must be a direct WhatsApp id or phone number",
        );
      }
      const contacts = await this.searchDirectory(id, 50);
      const known = contacts.find((contact) => contact.remote_id === id);
      const phoneDigits = id.endsWith("@s.whatsapp.net")
        ? id.split("@")[0] ?? ""
        : "";
      return {
        chat: {
          remote_id: id,
          title:
            request.title?.trim() ||
            known?.title ||
            (phoneDigits === "" ? id : `+${phoneDigits}`),
          ...(known?.username === undefined
            ? {}
            : { username: known.username }),
          ...(phoneDigits === "" ? {} : { phone: `+${phoneDigits}` }),
        },
        created: !(known?.existing_chat ?? false),
      };
    }
    if (phone !== "") {
      if (!/^[+\d\s().-]+$/.test(phone)) {
        throw new InvalidRequestError(
          "phone must contain only phone-number characters",
        );
      }
      const digits = phone.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) {
        throw new InvalidRequestError(
          "phone must be a full international number, 7-15 digits",
        );
      }
      return {
        chat: {
          remote_id: `${digits}@s.whatsapp.net`,
          title: request.title?.trim() || `+${digits}`,
          phone: `+${digits}`,
        },
        created: true,
      };
    }
    if (username !== "") {
      const target = username.replace(/^@/, "").trim().toLowerCase();
      if (target === "") {
        throw new InvalidRequestError("username must not be empty");
      }
      const matches = await this.searchDirectory(target, 20);
      const found = matches.find(
        (contact) =>
          contact.username !== undefined &&
          contact.username.toLowerCase() === target,
      );
      if (found === undefined) {
        throw new NotFoundError("WhatsApp username not found in contacts");
      }
      return {
        chat: {
          remote_id: found.remote_id,
          title: found.title,
          ...(found.username === undefined ? {} : { username: found.username }),
          ...(found.phone === undefined ? {} : { phone: found.phone }),
        },
        created: !(found.existing_chat ?? false),
      };
    }
    throw new InvalidRequestError(
      "one of remote_id, user_id, username, or phone is required",
    );
  }

  async backfillMedia(
    _options: { limit?: number } = {},
  ): Promise<BackfillReport> {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    // The fake adapter has no network to re-request media from.
    return {
      processed: 0,
      attached: 0,
      requested: 0,
      failed: 0,
      skipped: 0,
      stopped: "exhausted",
      error: null,
      totals: { processed: 0, attached: 0, failed: 0 },
    };
  }

  async edit(_request: EditRequest): Promise<void> {
    // The fake adapter has no durable message store to edit.
  }

  async delete(_request: DeleteRequest): Promise<void> {
    // The fake adapter has no durable message store to delete from.
  }

  async read(_request: ReadRequest): Promise<void> {
    // Receipts are not simulated.
  }

  async typing(_request: TypingRequest): Promise<void> {
    // Presence is not simulated.
  }

  async mute(request: MuteRequest): Promise<MuteResult> {
    // The fake adapter has no app-state store to write a mute into, but it
    // reports the same propagation result as the real adapter.
    const plan = planMute(request);
    if (!plan.applied) {
      return { applied: false, reason: plan.reason };
    }
    return { applied: true, platform_mode: plan.platform_mode };
  }

  /** In-memory group metadata so the admin routes are exercisable. */
  private readonly groups = new Map<
    string,
    {
      subject: string;
      description: string;
      announcement: boolean;
      locked: boolean;
      approvalRequired: boolean;
      participants: string[];
    }
  >();

  private groupState(groupId: string) {
    const existing = this.groups.get(groupId);
    if (existing !== undefined) return existing;
    const created = {
      subject: "Mock group",
      description: "",
      announcement: false,
      locked: false,
      approvalRequired: false,
      participants: [MOCK_PHONE_NUMBER],
    };
    this.groups.set(groupId, created);
    return created;
  }

  private groupPayload(groupId: string): GroupEventData {
    const group = this.groupState(groupId);
    return {
      remote_id: groupId,
      subject: group.subject,
      description: group.description,
      announce: group.announcement,
      restrict: group.locked,
      approval_required: group.approvalRequired,
      size: group.participants.length,
      participants: group.participants.map((remote_id) => ({
        remote_id,
        admin: remote_id === MOCK_PHONE_NUMBER ? "superadmin" : null,
      })),
    };
  }

  async groupMetadata(groupId: string): Promise<GroupEventData> {
    this.requireRunning();
    return this.groupPayload(groupId);
  }

  async updateGroupSubject(
    request: GroupSubjectRequest,
  ): Promise<GroupEventData> {
    this.requireRunning();
    this.groupState(request.group_id).subject = request.subject;
    return this.groupPayload(request.group_id);
  }

  async updateGroupDescription(
    request: GroupDescriptionRequest,
  ): Promise<GroupEventData> {
    this.requireRunning();
    this.groupState(request.group_id).description = request.description;
    return this.groupPayload(request.group_id);
  }

  async updateGroupParticipants(
    request: GroupParticipantsRequest,
  ): Promise<GroupEventData> {
    this.requireRunning();
    const group = this.groupState(request.group_id);
    for (const participant of request.participants) {
      const present = group.participants.includes(participant);
      if (request.action === "add" && !present) {
        group.participants.push(participant);
      }
      if (request.action === "remove" && present) {
        group.participants = group.participants.filter(
          (entry) => entry !== participant,
        );
      }
    }
    return this.groupPayload(request.group_id);
  }

  async updateGroupSettings(
    request: GroupSettingsRequest,
  ): Promise<GroupEventData> {
    this.requireRunning();
    const group = this.groupState(request.group_id);
    if (request.announcement !== undefined) {
      group.announcement = request.announcement;
    }
    if (request.locked !== undefined) group.locked = request.locked;
    if (request.approval_required !== undefined) {
      group.approvalRequired = request.approval_required;
    }
    return this.groupPayload(request.group_id);
  }

  async leaveGroup(request: GroupLeaveRequest): Promise<void> {
    this.requireRunning();
    this.groups.delete(request.group_id);
  }

  private requireRunning(): void {
    if (!this.running) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
  }

  private emit(event: BridgeEventPayload): void {
    try {
      this.context.callbacks.onEvent(event);
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit event",
      );
    }
  }

  private setStatus(next: {
    state: WhatsAppStatus["state"];
    phone_number: string | null;
    last_error: string | null;
    last_error_code?: WhatsAppStatus["last_error_code"];
  }): void {
    this.statusSequence += 1;
    this.statusValue = {
      state: next.state,
      connected: next.state === "connected",
      phone_number: next.phone_number,
      last_error: next.last_error,
      last_error_code: next.last_error_code ?? null,
      updated_at: nowRfc3339(),
      sequence: this.statusSequence,
    };
    try {
      this.context.callbacks.onStatus({ ...this.statusValue });
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "mock adapter failed to emit status",
      );
    }
  }

  private later(callback: () => void, delayMs: number): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, delayMs);
    timer.unref?.();
    this.timers.add(timer);
  }

  private clearTimers(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}

function mockParseDirectId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed.includes("@")) {
    const at = trimmed.indexOf("@");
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
  if (!/^[+\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `${digits}@s.whatsapp.net`;
}

function echoClientId(request: SendRequest): string | undefined {
  return typeof request.client_id === "string" && request.client_id.trim() !== ""
    ? request.client_id.trim()
    : undefined;
}

function validateMockQuoteContext(request: SendRequest): void {
  const replyContext = readRequestReplyContext(request);
  if (
    request.reply_to_remote_id === null ||
    replyContext.chatRemoteId === null
  ) {
    return;
  }
  const source = normalizeQuoteJid(replyContext.chatRemoteId);
  if (source === null) {
    throw new BadRequestError(
      "reply_to_chat_remote_id is not a valid WhatsApp JID",
    );
  }
  const target = normalizeQuoteJid(request.remote_id);
  if (target !== null && source === target) return;
  if (normalizeQuoteStanzaId(request.reply_to_remote_id) === null) {
    throw new BadRequestError("reply_to_remote_id is not a valid stanza id");
  }
}

function mockQuotedSnapshot(request: SendRequest) {
  const replyContext = readRequestReplyContext(request);
  if (
    request.reply_to_remote_id === null ||
    replyContext.chatRemoteId === null
  ) {
    return undefined;
  }
  const source = normalizeQuoteJid(replyContext.chatRemoteId);
  if (source === null) {
    throw new BadRequestError(
      "reply_to_chat_remote_id is not a valid WhatsApp JID",
    );
  }
  const target = normalizeQuoteJid(request.remote_id);
  if (target !== null && source === target) {
    // Same-chat replies keep the normal reply path and ignore the snapshot.
    return undefined;
  }
  if (normalizeQuoteStanzaId(request.reply_to_remote_id) === null) {
    throw new BadRequestError("reply_to_remote_id is not a valid stanza id");
  }
  if (replyContext.snapshot === undefined || replyContext.snapshot === null) {
    return undefined;
  }
  const snapshot = normalizeReplySnapshot(replyContext.snapshot);
  const participant =
    normalizeQuoteParticipant(replyContext.participant) ??
    normalizeQuoteParticipant(snapshot?.sender_remote_id ?? null);
  return snapshotToBridgeQuotedSnapshot(
    snapshot,
    request.reply_to_remote_id,
    participant,
  );
}

function buildEcho(
  request: SendRequest,
  remoteMessageId: string,
  timestamp: string,
): MessageEventData {
  const media = request.media === null ? undefined : mockMediaRef(request);
  const clientId = echoClientId(request);
  const quotedSnapshot = mockQuotedSnapshot(request);
  const message: BridgeMessage = {
    remote_id: remoteMessageId,
    sender_remote_id: request.remote_id,
    sender_name: "Mock contact",
    timestamp,
    direction: "incoming",
    kind: request.media?.kind ?? "text",
    view_once: request.view_once,
    ...(request.text !== null ? { text: request.text } : {}),
    ...(media !== undefined ? { media } : {}),
    ...(request.reply_to_remote_id !== null
      ? { reply_to_remote_id: request.reply_to_remote_id }
      : {}),
    ...(quotedSnapshot !== undefined
      ? { quoted_snapshot: quotedSnapshot }
      : {}),
    status: "delivered",
    ...(clientId !== undefined ? { client_id: clientId } : {}),
  };

  return {
    chat: {
      remote_id: request.remote_id,
      title: request.remote_id,
      kind: chatKindFromJid(request.remote_id),
    },
    message,
    raw_metadata: {
      source: "mock",
      ...(clientId !== undefined ? { client_id: clientId } : {}),
    },
  };
}

function buildPollEcho(
  request: SendRequest,
  poll: BridgePoll,
  remoteMessageId: string,
  timestamp: string,
): MessageEventData {
  const clientId = echoClientId(request);
  const quotedSnapshot = mockQuotedSnapshot(request);
  const message: BridgeMessage = {
    remote_id: remoteMessageId,
    sender_remote_id: request.remote_id,
    sender_name: "Mock contact",
    timestamp,
    direction: "incoming",
    kind: "poll",
    text: poll.question,
    poll,
    view_once: false,
    ...(quotedSnapshot !== undefined
      ? { quoted_snapshot: quotedSnapshot }
      : {}),
    status: "delivered",
    ...(clientId !== undefined ? { client_id: clientId } : {}),
  };

  return {
    chat: {
      remote_id: request.remote_id,
      title: request.remote_id,
      kind: chatKindFromJid(request.remote_id),
    },
    message,
    raw_metadata: {
      source: "mock",
      poll: true,
      ...(clientId !== undefined ? { client_id: clientId } : {}),
    },
  };
}

function mockMediaRef(request: SendRequest): MediaRef {
  const media = request.media;
  if (media === null) {
    throw new Error("mock media ref requested without media");
  }
  return {
    id: media.id,
    kind: media.kind,
    mime_type: media.mime_type,
    file_name: media.file_name,
    size_bytes: 0,
    width: null,
    height: null,
    duration_ms: media.duration_ms ?? null,
    thumbnail_available: false,
    // Required by the server's MediaRef deserializer (serde has no implicit
    // default for bools); the mock must match the upload response shape.
    view_once: request.view_once,
    ephemeral: false,
    ...(media.kind === "audio"
      ? {
          voice_note: media.voice_note === true,
          waveform: null,
        }
      : {}),
  };
}
