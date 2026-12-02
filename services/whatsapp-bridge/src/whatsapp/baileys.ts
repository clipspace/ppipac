import makeWASocket, {
  Browsers,
  BufferJSON,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getContentType,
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
  type WAMessage,
  type WAMessageKey,
  type WAMessageUpdate,
  type WASocket,
} from "baileys";

import type { LoggerLike } from "../events.js";
import { BadRequestError, BridgeUnavailableError, safeErrorMessage } from "../errors.js";
import { chunk } from "../validation.js";
import type {
  BridgeEventPayload,
  BridgeMessage,
  ChatEventData,
  ContactEventData,
  DeleteRequest,
  EditRequest,
  MediaRef,
  MessageEventData,
  QrEventData,
  ReadRequest,
  SendRequest,
  SendResult,
  TypingRequest,
  WhatsAppStatus,
} from "../types.js";
import type {
  AdapterCallbacks,
  SessionContext,
  WhatsAppAdapter,
  WhatsAppSession,
} from "./adapter.js";
import { fetchOutgoingMedia, uploadIncomingMedia } from "./media.js";
import {
  chatKindFromJid,
  detectViewOnce,
  extractMediaInfo,
  extractProtocolInfo,
  extractReplyTo,
  extractText,
  isNewsletterJid,
  isStatusBroadcast,
  mapMessageStatus,
  mapReceiptStatus,
  messageKindFromContent,
  normalizeContent,
  nowRfc3339,
  phoneFromJid,
  timestampToMs,
  timestampToRfc3339,
  toE164,
} from "./normalize.js";

const QR_TTL_MS = 60_000;
const MESSAGE_CACHE_LIMIT = 2_000;

interface SerializedAuthState {
  creds: AuthenticationCreds;
  keys: Record<string, Record<string, unknown>>;
}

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
}

export class BaileysWhatsAppAdapter implements WhatsAppAdapter {
  readonly name = "baileys";

  createSession(context: SessionContext): WhatsAppSession {
    return new BaileysSession(context);
  }
}

export { BaileysWhatsAppAdapter as BaileysAdapter };

class BaileysSession implements WhatsAppSession {
  private readonly logger: LoggerLike;
  private readonly contactNames = new Map<string, string>();
  private readonly chatTitles = new Map<string, string>();
  private readonly groupSubjects = new Map<string, string>();
  private readonly messageCache = new Map<string, WAMessage>();

  private sock: WASocket | null = null;
  private authState: AuthenticationState | null = null;
  private keyStore: MemoryKeyStore | null = null;
  private statusValue: WhatsAppStatus = {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    updated_at: nowRfc3339(),
  };
  private manualStop = false;
  private disposed = false;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly context: SessionContext) {
    this.logger =
      context.logger.child?.({ module: "baileys" }) ?? context.logger;
  }

  status(): WhatsAppStatus {
    return { ...this.statusValue };
  }

  async start(): Promise<void> {
    if (this.sock !== null) return;
    this.manualStop = false;
    const auth = await this.ensureAuthState();
    if (this.sock !== null) return;

    const version = await fetchLatestBaileysVersion()
      .then((result) => result.version)
      .catch(() => undefined);

    const sock = makeWASocket({
      auth,
      printQRInTerminal: false,
      browser: Browsers.ubuntu("ppipac"),
      syncFullHistory: true,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      ...(version === undefined ? {} : { version }),
      logger: this.logger as unknown as SocketConfig["logger"],
      getMessage: async (key: WAMessageKey) => {
        if (key.id === undefined || key.id === null) return undefined;
        return this.messageCache.get(key.id)?.message ?? undefined;
      },
      cachedGroupMetadata: async (jid: string) => {
        const subject = this.groupSubjects.get(jid);
        if (subject === undefined) return undefined;
        return {
          id: jid,
          subject,
          participants: [],
          owner: undefined,
        } satisfies GroupMetadata;
      },
    });

    this.sock = sock;
    this.attach(sock);
    this.setStatus({ state: "pairing", last_error: null });
  }

  async stop(): Promise<void> {
    this.manualStop = true;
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
    await this.flushCreds();
    this.setStatus({ state: "disconnected", last_error: null });
  }

  async logout(): Promise<void> {
    this.manualStop = true;
    this.disposed = true;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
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
    this.setStatus({ state: "disconnected", last_error: null });
  }

  async send(request: SendRequest): Promise<SendResult> {
    const sock = this.requireSocket();
    const jid = request.remote_id;

    let content: AnyMessageContent;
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
      const viewOnce = request.view_once || request.media.view_once;
      content = buildMediaContent(
        request.media.kind,
        fetched.buffer,
        fetched.mimeType,
        request.media.file_name,
        caption,
        viewOnce,
      );
    } else {
      if (request.text === null || request.text === "") {
        throw new BadRequestError("text or media is required");
      }
      content = { text: request.text };
    }

    const options: MiscMessageGenerationOptions = {};
    if (request.reply_to_remote_id !== null) {
      options.quoted = this.quotedMessage(jid, request.reply_to_remote_id);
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

  async edit(request: EditRequest): Promise<void> {
    const sock = this.requireSocket();
    await sock.sendMessage(request.remote_id, {
      text: request.text,
      edit: {
        remoteJid: request.remote_id,
        fromMe: true,
        id: request.message_remote_id,
      },
    });
  }

  async delete(request: DeleteRequest): Promise<void> {
    if (!request.for_everyone) return;
    const sock = this.requireSocket();
    await sock.sendMessage(request.remote_id, {
      delete: {
        remoteJid: request.remote_id,
        fromMe: true,
        id: request.message_remote_id,
      },
    });
  }

  async read(request: ReadRequest): Promise<void> {
    const sock = this.requireSocket();
    await sock.readMessages(
      request.message_remote_ids.map((id) => ({
        remoteJid: request.remote_id,
        id,
      })),
    );
  }

  async typing(request: TypingRequest): Promise<void> {
    const sock = this.requireSocket();
    await sock.sendPresenceUpdate(
      request.is_typing ? "composing" : "paused",
      request.remote_id,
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
    this.keyStore = new MemoryKeyStore(parsed.keys, () => this.scheduleSave());
    this.authState = {
      creds: parsed.creds,
      keys: makeCacheableSignalKeyStore(
        this.keyStore,
        this.logger as unknown as SocketConfig["logger"],
      ),
    };
    if (stored === null) this.scheduleSave();
    return this.authState;
  }

  private scheduleSave(): void {
    if (this.disposed) return;
    this.dirty = true;
    if (this.saveTimer !== null) return;
    const delay = this.context.config.credentialSaveDebounceMs;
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
    } catch (error) {
      this.dirty = true;
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "failed to persist WhatsApp credentials",
      );
      if (!this.disposed && this.saveTimer === null) {
        this.saveTimer = setTimeout(() => {
          this.saveTimer = null;
          void this.persistNow();
        }, Math.max(1_000, this.context.config.credentialSaveDebounceMs));
        this.saveTimer.unref?.();
      }
    }
  }

  private serializeAuthState(): SerializedAuthState | null {
    if (this.authState === null || this.keyStore === null) return null;
    const value = {
      creds: this.authState.creds,
      keys: this.keyStore.snapshot(),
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
      void this.handleConnectionUpdate(update).catch((error) =>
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
    sock.ev.on("messages.update", (updates) => {
      void this.handleMessagesUpdate(updates).catch((error) =>
        this.logHandlerError("messages.update", error),
      );
    });
    sock.ev.on("messages.reaction", (reactions) => {
      try {
        this.handleReactions(reactions);
      } catch (error) {
        this.logHandlerError("messages.reaction", error);
      }
    });
    sock.ev.on("message-receipt.update", (receipts) => {
      try {
        this.handleReceipts(receipts);
      } catch (error) {
        this.logHandlerError("message-receipt.update", error);
      }
    });
    sock.ev.on("presence.update", (presence) => {
      try {
        this.handlePresence(presence);
      } catch (error) {
        this.logHandlerError("presence.update", error);
      }
    });
    sock.ev.on("contacts.upsert", (contacts) => {
      try {
        this.handleContacts(contacts);
      } catch (error) {
        this.logHandlerError("contacts.upsert", error);
      }
    });
    sock.ev.on("contacts.update", (contacts) => {
      try {
        this.handleContacts(contacts);
      } catch (error) {
        this.logHandlerError("contacts.update", error);
      }
    });
    sock.ev.on("chats.upsert", (chats) => {
      try {
        this.handleChats(chats);
      } catch (error) {
        this.logHandlerError("chats.upsert", error);
      }
    });
    sock.ev.on("chats.update", (chats) => {
      try {
        this.handleChats(chats);
      } catch (error) {
        this.logHandlerError("chats.update", error);
      }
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
    sock.ev.on("messaging-history.set", (history) => {
      void this.handleHistory(history).catch((error) =>
        this.logHandlerError("messaging-history.set", error),
      );
    });
  }

  private async handleConnectionUpdate(
    update: Partial<ConnectionState>,
  ): Promise<void> {
    if (update.qr !== undefined && update.qr !== "") {
      this.setStatus({ state: "pairing", last_error: null });
      const qr: QrEventData = {
        qr: update.qr,
        expires_at: new Date(Date.now() + QR_TTL_MS).toISOString(),
      };
      this.context.callbacks.onQr(qr);
    }

    if (update.connection === "open") {
      const phone = toE164(this.sock?.user?.id);
      this.setStatus({
        state: "connected",
        phone_number: phone,
        last_error: null,
      });
    }

    if (update.connection === "close") {
      const statusCode = disconnectStatusCode(update.lastDisconnect?.error);
      const loggedOut = statusCode === DisconnectReason.loggedOut;
      const error = loggedOut
        ? "WhatsApp logged out"
        : disconnectMessage(update.lastDisconnect?.error);
      this.sock = null;
      if (this.manualStop) return;
      this.setStatus({
        state: loggedOut ? "error" : "disconnected",
        last_error: error,
      });
      this.context.callbacks.onDisconnect({ loggedOut, error });
    }
  }

  private async handleMessagesUpsert(event: {
    messages: WAMessage[];
    type: "append" | "notify";
  }): Promise<void> {
    for (const message of event.messages) {
      try {
        this.cacheMessage(message);
        const chatId = message.key.remoteJid;
        if (chatId === undefined || chatId === null) continue;
        if (isStatusBroadcast(chatId)) continue;

        const content = normalizeMessageContent(message.message);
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

  private async handleMessagesUpdate(updates: WAMessageUpdate[]): Promise<void> {
    for (const update of updates) {
      const chatId = update.key.remoteJid;
      const messageId = update.key.id;
      if (
        chatId === undefined ||
        chatId === null ||
        messageId === undefined ||
        messageId === null
      ) {
        continue;
      }

      const changed = update.update;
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
            data: {
              chat_remote_id: chatId,
              message_remote_ids: [messageId],
              status,
              timestamp: timestampToRfc3339(
                changed.messageTimestamp ?? Date.now(),
              ),
            },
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

  private handleReactions(
    reactions: Array<{ key: WAMessageKey; reaction: proto.IReaction }>,
  ): void {
    for (const entry of reactions) {
      const chatId = entry.key.remoteJid;
      const targetId = entry.key.id;
      if (
        chatId === undefined ||
        chatId === null ||
        targetId === undefined ||
        targetId === null
      ) {
        continue;
      }
      const reaction = entry.reaction;
      const emoji = typeof reaction.text === "string" ? reaction.text : "";
      const sender =
        reaction.key?.participant ?? reaction.key?.remoteJid ?? chatId;
      this.emit({
        type: "reaction",
        data: {
          chat_remote_id: chatId,
          message_remote_id: targetId,
          emoji,
          sender_remote_id: sender,
          timestamp: timestampToRfc3339(
            reaction.senderTimestampMs ?? Date.now(),
          ),
          ...(emoji === "" ? { remove: true } : {}),
        },
      });
    }
  }

  private handleReceipts(receipts: MessageUserReceiptUpdate[]): void {
    const groups = new Map<
      string,
      {
        chatId: string;
        status: "sent" | "delivered" | "read";
        ids: Set<string>;
        timestampMs: number;
      }
    >();

    for (const entry of receipts) {
      const chatId = entry.key.remoteJid;
      const messageId = entry.key.id;
      if (
        chatId === undefined ||
        chatId === null ||
        messageId === undefined ||
        messageId === null
      ) {
        continue;
      }
      const receipt = entry.receipt;
      let status: "sent" | "delivered" | "read" | null = null;
      let timestampValue: unknown = Date.now();
      if (receipt.readTimestamp !== undefined && receipt.readTimestamp !== null) {
        status = "read";
        timestampValue = receipt.readTimestamp;
      } else if (
        receipt.receiptTimestamp !== undefined &&
        receipt.receiptTimestamp !== null
      ) {
        status = "delivered";
        timestampValue = receipt.receiptTimestamp;
      } else if (
        receipt.playedTimestamp !== undefined &&
        receipt.playedTimestamp !== null
      ) {
        status = "read";
        timestampValue = receipt.playedTimestamp;
      }
      if (status === null) continue;

      const key = `${chatId}|${status}`;
      const timestampMs = timestampToMs(timestampValue);
      const group = groups.get(key);
      if (group === undefined) {
        groups.set(key, {
          chatId,
          status,
          ids: new Set([messageId]),
          timestampMs,
        });
      } else {
        group.ids.add(messageId);
        group.timestampMs = Math.max(group.timestampMs, timestampMs);
      }
    }

    for (const group of groups.values()) {
      this.emit({
        type: "receipt",
        data: {
          chat_remote_id: group.chatId,
          message_remote_ids: [...group.ids],
          status: group.status,
          timestamp: new Date(group.timestampMs).toISOString(),
        },
      });
    }
  }

  private handlePresence(presence: {
    id: string;
    presences: Record<
      string,
      { lastKnownPresence: string; lastSeen?: number }
    >;
  }): void {
    for (const [participant, data] of Object.entries(presence.presences)) {
      const timestamp = timestampToRfc3339(data.lastSeen ?? Date.now());
      switch (data.lastKnownPresence) {
        case "composing":
        case "recording":
          this.emit({
            type: "typing",
            data: {
              chat_remote_id: presence.id,
              sender_remote_id: participant,
              is_typing: true,
              timestamp,
            },
          });
          break;
        case "paused":
          this.emit({
            type: "typing",
            data: {
              chat_remote_id: presence.id,
              sender_remote_id: participant,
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
              chat_remote_id: presence.id,
              sender_remote_id: participant,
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

  private handleContacts(contacts: Array<Partial<Contact>>): void {
    const events = this.mapContacts(contacts);
    for (const batch of chunk(events, 100)) {
      this.emit({ type: "contacts", data: { contacts: batch } });
    }
  }

  private mapContacts(contacts: Array<Partial<Contact>>): ContactEventData[] {
    const events: ContactEventData[] = [];
    for (const contact of contacts) {
      const data = contactEvent(contact);
      if (data === null) continue;
      if (data.name !== undefined) this.contactNames.set(data.remote_id, data.name);
      events.push(data);
    }
    return events;
  }

  private handleChats(chats: Array<Partial<Chat>>): void {
    for (const chat of chats) {
      const data = this.chatEventFromConversation(chat);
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
        },
      });
    }
  }

  private async handleHistory(history: {
    chats: Chat[];
    contacts: Contact[];
    messages: WAMessage[];
  }): Promise<void> {
    const contacts = this.mapContacts(history.contacts ?? []);
    for (const batch of chunk(contacts, 100)) {
      this.emit({ type: "contacts", data: { contacts: batch } });
    }

    const chats: ChatEventData[] = [];
    for (const conversation of history.chats ?? []) {
      const data = this.chatEventFromConversation(conversation);
      if (data === null) continue;
      chats.push(data);
      this.emit({ type: "chat", data });
    }

    const messages: MessageEventData[] = [];
    if (this.context.config.importHistoryMessages) {
      for (const message of history.messages ?? []) {
        try {
          this.cacheMessage(message);
          const chatId = message.key.remoteJid;
          if (chatId === undefined || chatId === null) continue;
          if (isStatusBroadcast(chatId)) continue;
          const content = normalizeMessageContent(message.message);
          if (content === undefined || content === null) continue;
          if (messageKindFromContent(content) === "system") continue;
          const data = await this.buildMessageEvent(message, {
            historical: true,
          });
          if (data !== null) {
            messages.push(data);
            this.emit({ type: "message", data });
          }
        } catch (error) {
          this.logHandlerError("messaging-history.set[message]", error);
        }
      }
    }

    // Batch summary for servers that prefer one history insert over replaying
    // individual events. The dispatcher is at-least-once, so duplicates are
    // expected and the server deduplicates by remote id.
    this.emit({
      type: "history",
      data: { chats, contacts, messages },
    });
  }

  /* ----------------------------------------------------------------------- */
  /* Normalization                                                           */
  /* ----------------------------------------------------------------------- */

  private async buildMessageEvent(
    message: WAMessage,
    options: { historical: boolean },
  ): Promise<MessageEventData | null> {
    const chatId = message.key.remoteJid;
    const messageId = message.key.id;
    if (
      chatId === undefined ||
      chatId === null ||
      messageId === undefined ||
      messageId === null
    ) {
      return null;
    }
    if (isStatusBroadcast(chatId)) return null;

    const rawContent = message.message;
    if (rawContent === undefined || rawContent === null) return null;

    const viewOnce = detectViewOnce(rawContent);
    const content = normalizeMessageContent(rawContent);
    if (content === undefined) return null;
    const contentType = getContentType(content);
    if (contentType === undefined || contentType === "protocolMessage") {
      return null;
    }

    const kind = messageKindFromContent(content);
    const text = extractText(content);
    const replyTo = extractReplyTo(content);
    const mediaInfo = extractMediaInfo(content);
    let media: MediaRef | undefined;
    let mediaFailed = false;

    if (mediaInfo !== null) {
      const shouldDownload =
        !options.historical ||
        viewOnce ||
        this.context.config.downloadHistoryMedia;
      if (shouldDownload) {
        try {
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
          media = await uploadIncomingMedia(
            this.context.server,
            this.context.internalBaseUrl,
            this.context.userId,
            {
              buffer: Buffer.from(buffer),
              info: mediaInfo,
              viewOnce,
            },
          );
        } catch (error) {
          mediaFailed = true;
          this.logger.warn(
            {
              chatId,
              messageId,
              mediaKind: mediaInfo.kind,
              error: safeErrorMessage(error),
            },
            "failed to archive WhatsApp media",
          );
        }
      }
    }

    const senderRemoteId = message.key.participant ?? chatId;
    const senderName =
      message.pushName ?? this.contactNames.get(senderRemoteId) ?? "";
    const chat = this.chatRef(
      chatId,
      message.key.fromMe === true ? null : (message.pushName ?? null),
    );

    const status = mapMessageStatus(message.status);
    const bridgeMessage: BridgeMessage = {
      remote_id: messageId,
      sender_remote_id: senderRemoteId,
      sender_name: senderName,
      timestamp: timestampToRfc3339(message.messageTimestamp),
      direction: message.key.fromMe === true ? "outgoing" : "incoming",
      kind,
      view_once: viewOnce,
      ...(text !== null ? { text } : {}),
      ...(media !== undefined ? { media } : {}),
      ...(replyTo !== null ? { reply_to_remote_id: replyTo } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(options.historical ? { historical: true } : {}),
    };

    return {
      chat,
      message: bridgeMessage,
      raw_metadata: {
        source: "baileys",
        content_type: contentType,
        ...(mediaFailed ? { media_unavailable: true } : {}),
      },
    };
  }

  private chatRef(chatId: string, pushName: string | null): {
    remote_id: string;
    title: string;
    kind: "direct" | "group" | "channel" | "unknown";
  } {
    const kind = chatKindFromJid(chatId);
    let title: string | undefined;
    if (kind === "group") {
      title = this.groupSubjects.get(chatId) ?? this.chatTitles.get(chatId);
    } else if (kind === "channel" || isNewsletterJid(chatId)) {
      title = this.chatTitles.get(chatId);
    } else {
      title =
        this.contactNames.get(chatId) ??
        this.chatTitles.get(chatId) ??
        pushName ??
        undefined;
    }
    return {
      remote_id: chatId,
      title: title ?? toE164(chatId) ?? phoneFromJid(chatId) ?? chatId,
      kind,
    };
  }

  private chatEventFromConversation(chat: Partial<Chat>): ChatEventData | null {
    const id = chat.id;
    if (id === undefined || id === null || id === "") return null;
    const name = chat.name ?? undefined;
    if (name !== undefined && name !== "") this.chatTitles.set(id, name);
    const kind = chatKindFromJid(id);
    const title =
      name ??
      this.contactNames.get(id) ??
      this.chatTitles.get(id) ??
      toE164(id) ??
      id;
    const lastTimestamp =
      chat.conversationTimestamp ??
      (chat as Chat & { lastMessageRecvTimestamp?: number | null })
        .lastMessageRecvTimestamp;
    return {
      remote_id: id,
      title,
      kind,
      ...(typeof chat.unreadCount === "number"
        ? { unread_count: chat.unreadCount }
        : {}),
      ...(lastTimestamp !== undefined && lastTimestamp !== null
        ? { last_message_at: timestampToRfc3339(lastTimestamp) }
        : {}),
    };
  }

  /* ----------------------------------------------------------------------- */
  /* Helpers                                                                 */
  /* ----------------------------------------------------------------------- */

  private setStatus(next: {
    state: WhatsAppStatus["state"];
    phone_number?: string | null;
    last_error?: string | null;
  }): void {
    const status: WhatsAppStatus = {
      state: next.state,
      connected: next.state === "connected",
      phone_number:
        next.phone_number !== undefined
          ? next.phone_number
          : this.statusValue.phone_number,
      last_error:
        next.last_error !== undefined ? next.last_error : this.statusValue.last_error,
      updated_at: nowRfc3339(),
    };
    this.statusValue = status;
    this.context.callbacks.onStatus({ ...status });
  }

  private emit(event: BridgeEventPayload): void {
    this.context.callbacks.onEvent(event);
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

  private quotedMessage(jid: string, id: string): WAMessage {
    const cached = this.messageCache.get(id);
    if (cached !== undefined) return cached;
    return {
      key: { remoteJid: jid, fromMe: false, id },
      message: { conversation: "" },
    };
  }

  private requireSocket(): WASocket {
    if (this.sock === null || this.manualStop) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    return this.sock;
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

function buildMediaContent(
  kind: SendRequest["media"] extends null ? never : NonNullable<SendRequest["media"]>["kind"],
  buffer: Buffer,
  mimeType: string,
  fileName: string | null,
  caption: string | undefined,
  viewOnce: boolean,
): AnyMessageContent {
  const captionPart = caption === undefined ? {} : { caption };
  const viewOncePart = viewOnce ? { viewOnce: true } : {};

  switch (kind) {
    case "image":
      return {
        image: buffer,
        mimetype: mimeType,
        ...captionPart,
        ...viewOncePart,
      };
    case "video":
      return {
        video: buffer,
        mimetype: mimeType,
        ...captionPart,
        ...viewOncePart,
      };
    case "audio":
      return {
        audio: buffer,
        mimetype: mimeType,
        ptt: false,
        ...viewOncePart,
      };
    case "document":
      return {
        document: buffer,
        mimetype: mimeType,
        fileName: fileName ?? "file",
        ...captionPart,
      };
    case "sticker":
      return {
        sticker: buffer,
        mimetype: mimeType,
      };
  }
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

function contactEvent(contact: Partial<Contact>): ContactEventData | null {
  const id = contact.id;
  if (typeof id !== "string" || id === "") return null;

  const name =
    contact.name ?? contact.notify ?? contact.verifiedName ?? contact.username;
  const phone =
    typeof contact.phoneNumber === "string" &&
    contact.phoneNumber.startsWith("+")
      ? contact.phoneNumber
      : (toE164(contact.phoneNumber) ?? toE164(id));

  return {
    remote_id: id,
    ...(typeof name === "string" && name !== "" ? { name } : {}),
    ...(phone !== null ? { phone_number: phone } : {}),
  };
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

// Keep the import meaningful for adapters that want normalized user ids.
export function normalizeJid(jid: string): string {
  return jidNormalizedUser(jid);
}

export function isGroupJid(jid: string): boolean {
  return isJidGroup(jid) === true;
}
