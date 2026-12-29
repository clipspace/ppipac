import { randomUUID } from "node:crypto";

import type { MetaConfig } from "../config.js";
import { credentialsToken } from "../credentials.js";
import {
  BadRequestError,
  BridgeError,
  BridgeUnavailableError,
  GraphApiError,
  UnsupportedCapabilityError,
  UnsupportedSourceError,
  safeErrorMessage,
} from "../errors.js";
import type { LoggerLike } from "../events.js";
import { makeEventId } from "../events.js";
import type { GraphClient } from "../graph/client.js";
import type { ServerClient } from "../server-client.js";
import type {
  BridgeEventDataMap,
  BridgeEventPayload,
  BridgeEventType,
  BridgeMessage,
  Capabilities,
  ConnectionEventData,
  ConnectionState,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  InstagramFeedPage,
  InstagramCommentRepliesPage,
  InstagramCommentRequest,
  InstagramCommentResult,
  InstagramCommentsPage,
  InstagramMediaLikeResult,
  InstagramMediaSaveResult,
  InstagramReelItem,
  InstagramReelsPage,
  InstagramStoriesPage,
  InstagramStoryTrayItem,
  LeaveRequest,
  MediaKind,
  MessageChatRef,
  MessageEventData,
  MetaCredentials,
  MetaSource,
  MetaStatus,
  MuteRequest,
  MuteResult,
  PollActionResult,
  PollCloseRequest,
  PollEventData,
  PollState,
  QuickReply,
  ReactRequest,
  ReadRequest,
  ReceiptEventData,
  SendRequest,
  SendResult,
  TypingRequest,
  VoteRequest,
} from "../types.js";
import {
  downloadIncomingAttachment,
  mediaKindForAttachment,
} from "./media.js";
import type {
  IncomingEvent,
  IncomingMessage,
  NormalizedEntry,
} from "./normalize.js";
import {
  LocalPollStore,
  draftPollState,
  renderPollCard,
} from "./polls.js";
import { unsupportedSourceMute } from "./mute.js";

export interface MetaSessionCallbacks {
  onEvent(event: BridgeEventPayload): void;
  onStatus(status: MetaStatus): void;
}

export interface AdapterSessionContext {
  accountId: string;
  userId: string;
  source: MetaSource;
  eventUrl: string;
  internalBaseUrl: string;
  credentials: MetaCredentials;
  config: MetaConfig;
  logger: LoggerLike;
  server: ServerClient;
  callbacks: MetaSessionCallbacks;
}

export interface MetaSessionContext extends AdapterSessionContext {
  graph: GraphClient;
  capabilities: Capabilities;
  adapterName: string;
}

export interface MetaSessionStopOptions {
  /**
   * Emit the persisted `connection: disconnected` event to the server.
   * Defaults to true so an explicit user stop/logout still reaches the
   * server. Process shutdown passes false: a deploy/restart must not look
   * like the user stopped the account, because the server skips resuming
   * accounts it believes were stopped by the user.
   */
  reportConnection?: boolean;
}

export interface MetaSession {
  start(): Promise<void>;
  stop(options?: MetaSessionStopOptions): Promise<void>;
  status(): MetaStatus;
  send(request: SendRequest): Promise<SendResult>;
  edit(request: EditRequest): Promise<void>;
  delete(request: DeleteRequest): Promise<void>;
  leave(request: LeaveRequest): Promise<void>;
  read(request: ReadRequest): Promise<void>;
  typing(request: TypingRequest): Promise<void>;
  /** Per-chat mute propagation; sources that cannot apply it answer applied:false. */
  mute(request: MuteRequest): Promise<MuteResult>;
  react(request: ReactRequest): Promise<void>;
  vote(request: VoteRequest): Promise<PollActionResult>;
  closePoll(request: PollCloseRequest): Promise<PollActionResult>;
  logout(): Promise<void>;
  handleWebhookEntry(entry: NormalizedEntry): Promise<void>;
  credentials(): MetaCredentials;
  /** Current profile photo URL for a chat or sender, when the source knows one. */
  profilePicture(remoteId: string): Promise<string | null>;
  /**
   * The largest photo the source offers, looked up on demand when a person
   * opens it. Sources without a separate original leave this out.
   */
  fullProfilePicture?(remoteId: string): Promise<string | null>;
  /**
   * Search the source's contact directory. Graph-backed accounts have no
   * directory and answer an empty list; Instagram user sessions search cached
   * inbox participants plus one bounded exact-username lookup.
   */
  searchDirectory(query: string, limit: number): Promise<DirectoryContact[]>;
  /**
   * Resolve a person to a direct chat peer without sending a message. Only
   * Instagram user sessions support it; other sources throw
   * `UnsupportedSourceError`.
   */
  resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult>;
  /** Read-only Instagram timeline feed; only personal Instagram sessions have it. */
  instagramFeed?(cursor: string | null): Promise<InstagramFeedPage>;
  /** Read-only Instagram reels; only personal Instagram sessions have it. */
  instagramReels?(cursor: string | null): Promise<InstagramReelsPage>;
  /** Resolve one Instagram reel/post by its URL shortcode. */
  instagramMedia?(shortcode: string): Promise<InstagramReelItem>;
  /** Read-only Instagram stories tray; only personal Instagram sessions have it. */
  instagramStories?(): Promise<InstagramStoriesPage>;
  /** Resolve one user's active story reel; only personal Instagram sessions have it. */
  instagramUserStory?(userPk: string): Promise<InstagramStoryTrayItem | null>;
  /** Like/unlike an Instagram post; only personal Instagram sessions have it. */
  likeMedia?(mediaIdOrPk: string, liked: boolean): Promise<InstagramMediaLikeResult>;
  /** Save/unsave an Instagram post; only personal Instagram sessions have it. */
  saveMedia?(mediaIdOrPk: string, saved: boolean): Promise<InstagramMediaSaveResult>;
  /** One page of comments; only personal Instagram sessions have it. */
  mediaComments?(mediaIdOrPk: string, cursor: string | null): Promise<InstagramCommentsPage>;
  /** One page of replies to a comment; only personal Instagram sessions have it. */
  mediaCommentReplies?(
    mediaIdOrPk: string,
    commentId: string,
    cursor: string | null,
  ): Promise<InstagramCommentRepliesPage>;
  /** Publish a comment, never retried; only personal Instagram sessions have it. */
  postMediaComment?(request: InstagramCommentRequest): Promise<InstagramCommentResult>;
  /** Report watched reels; only personal Instagram sessions have it. */
  markReelsSeen?(mediaIds: string[]): Promise<void>;
}

export interface MetaAdapter {
  readonly name: string;
  readonly source: MetaSource;
  readonly capabilities: Capabilities;
  createSession(context: AdapterSessionContext): MetaSession;
}

interface Profile {
  name: string | null;
  username: string | null;
  avatar_url: string | null;
}

interface CachedProfile {
  profile: Profile | null;
  expires_at_ms: number;
}

interface OutgoingMessage {
  id: string;
  timestamp_ms: number;
}

const PROFILE_NEGATIVE_TTL_MS = 5 * 60 * 1000;
const MAX_OUTGOING_PER_CHAT = 500;
const MAX_MESSAGE_TEXT = 2000;
const MAX_QUICK_REPLIES = 13;

const FACEBOOK_REACTIONS: Record<string, string> = {
  "👍": "like",
  "❤️": "love",
  "❤": "love",
  "😍": "love",
  "😂": "smile",
  "🤣": "smile",
  "😆": "smile",
  "😊": "smile",
  "🙂": "smile",
  "😀": "smile",
  "😮": "wow",
  "😲": "wow",
  "😢": "sad",
  "😭": "sad",
  "😡": "angry",
  "😠": "angry",
  "👎": "dislike",
};

const FACEBOOK_REACTION_NAMES = new Set([
  "like",
  "love",
  "smile",
  "wow",
  "sad",
  "angry",
  "dislike",
]);

function stringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function cloneCapabilities(capabilities: Capabilities): Capabilities {
  return { ...capabilities };
}

/**
 * Stable machine reason for a start failure, matching what the ppipac server
 * resumes after a vault unlock: only `temporarily_unavailable`, `rate_limited`,
 * `network_error` and `transient` are retried; auth and config failures stay
 * stopped until the user acts.
 */
function startFailureCode(error: unknown): string {
  if (error instanceof GraphApiError) {
    if (
      error.graphCode === 190 ||
      error.graphCode === 102 ||
      error.status === 401
    ) {
      return "login_required";
    }
    if (
      error.status === 429 ||
      error.graphCode === 4 ||
      error.graphCode === 17 ||
      error.graphCode === 32 ||
      error.graphCode === 613
    ) {
      return "rate_limited";
    }
    if (error.status === 0 || error.status === 423 || error.status >= 500) {
      return "temporarily_unavailable";
    }
    return "bridge_error";
  }
  if (error instanceof BridgeError) {
    if (error.statusCode === 429 || error.code === "rate_limited") {
      return "rate_limited";
    }
    if (error.code === "unauthorized" || error.statusCode === 401) {
      return "login_required";
    }
    if (error.code === "bridge_unavailable") {
      // Missing page_id / token / ig_user_id is thrown as BridgeUnavailableError
      // during initialize but is a permanent config problem, not an outage.
      if (
        /(is required|is missing|requires a professional account)/i.test(
          error.message,
        )
      ) {
        return "bridge_error";
      }
      return "temporarily_unavailable";
    }
    if (error.statusCode === 423 || error.statusCode >= 500) {
      return "temporarily_unavailable";
    }
    return "bridge_error";
  }
  return "bridge_error";
}

/**
 * Shared implementation for both Meta sources. Subclasses only differ in how
 * the account is initialized (real Graph verification vs mock).
 */
export class BaseMetaSession implements MetaSession {
  protected readonly context: MetaSessionContext;
  protected readonly credentialsValue: MetaCredentials;
  protected readonly graph: GraphClient;
  protected readonly capabilities: Capabilities;
  protected readonly source: MetaSource;
  protected readonly accountId: string;
  protected readonly userId: string;
  protected readonly logger: LoggerLike;
  protected readonly server: ServerClient;
  protected readonly config: MetaConfig;
  protected readonly callbacks: MetaSessionCallbacks;
  protected readonly polls = new LocalPollStore();

  protected running = false;
  protected connected = false;
  protected remoteId: string | null = null;
  protected displayName: string | null = null;
  protected statusValue: MetaStatus;

  private readonly outgoing = new Map<string, OutgoingMessage[]>();
  private readonly profiles = new Map<string, CachedProfile>();

  constructor(context: MetaSessionContext) {
    this.context = context;
    this.credentialsValue = context.credentials;
    this.graph = context.graph;
    this.capabilities = context.capabilities;
    this.source = context.source;
    this.accountId = context.accountId;
    this.userId = context.userId;
    this.logger = context.logger;
    this.server = context.server;
    this.config = context.config;
    this.callbacks = context.callbacks;
    this.statusValue = {
      state: "disconnected",
      connected: false,
      source: this.source,
      remote_account_id: null,
      display_name: null,
      last_error: null,
      capabilities: cloneCapabilities(this.capabilities),
      updated_at: nowIso(),
    };
  }

  credentials(): MetaCredentials {
    return this.credentialsValue;
  }

  async profilePicture(remoteId: string): Promise<string | null> {
    const profile = await this.profileFor(remoteId);
    return profile?.avatar_url ?? null;
  }

  async searchDirectory(
    _query: string,
    _limit: number,
  ): Promise<DirectoryContact[]> {
    return [];
  }

  async resolveDirectChat(
    _request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    throw new UnsupportedSourceError(
      "this Meta source has no contact directory or direct chat creation",
    );
  }

  status(): MetaStatus {
    return {
      ...this.statusValue,
      capabilities:
        this.statusValue.capabilities === null
          ? null
          : cloneCapabilities(this.statusValue.capabilities),
    };
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.connected = false;
    this.setStatus("connecting", null, this.credentialsValue.display_name, null);

    try {
      await this.initialize();
      this.connected = true;
      this.setStatus("connected", this.remoteId, this.displayName, null);
      this.logger.info(
        { accountId: this.accountId, source: this.source, adapter: this.context.adapterName },
        "Meta session started",
      );
    } catch (error) {
      this.running = false;
      this.connected = false;
      const message = safeErrorMessage(error);
      const code = startFailureCode(error);
      this.setStatus("error", this.remoteId, this.displayName, message, code);
      this.logger.warn(
        {
          accountId: this.accountId,
          source: this.source,
          error: message,
          code,
        },
        "Meta session failed to start",
      );
    }
  }

  async stop(options: MetaSessionStopOptions = {}): Promise<void> {
    const wasDisconnected = this.statusValue.state === "disconnected";
    this.running = false;
    this.connected = false;
    this.setStatus(
      "disconnected",
      null,
      null,
      null,
      null,
      options.reportConnection !== false && !wasDisconnected,
    );
  }

  async logout(): Promise<void> {
    await this.stop();
  }

  protected async initialize(): Promise<void> {
    const token = this.token();
    if (this.source === "facebook") {
      const pageId = this.credentialsValue.page_id;
      if (pageId === null) {
        throw new BridgeUnavailableError(
          "Facebook page_id is required; a Page access token cannot be guessed",
        );
      }
      const info = await this.graph.getNode(pageId, "id,name", token);
      this.credentialsValue.page_id = pageId;
      this.remoteId = pageId;
      this.displayName =
        stringField(info, "name") ??
        this.credentialsValue.display_name ??
        `Facebook Page ${pageId}`;
      return;
    }

    let igUserId = this.credentialsValue.ig_user_id;
    if (igUserId === null && this.credentialsValue.page_id !== null) {
      const page = await this.graph.getNode(
        this.credentialsValue.page_id,
        "instagram_business_account{id,username,name}",
        token,
      );
      const nested = page["instagram_business_account"];
      if (typeof nested === "object" && nested !== null && !Array.isArray(nested)) {
        igUserId = stringField(nested as Record<string, unknown>, "id");
      }
    }
    if (igUserId === null) {
      throw new BridgeUnavailableError(
        "Instagram requires a professional account linked to a Facebook Page (ig_user_id)",
      );
    }
    const info = await this.graph.getNode(
      igUserId,
      "id,username,name",
      token,
    );
    this.credentialsValue.ig_user_id = igUserId;
    this.remoteId = igUserId;
    this.displayName =
      stringField(info, "name") ??
      stringField(info, "username") ??
      this.credentialsValue.display_name ??
      `Instagram ${igUserId}`;
  }

  /* ----------------------------------------------------------------------- */
  /* Mutations                                                               */
  /* ----------------------------------------------------------------------- */

  async send(request: SendRequest): Promise<SendResult> {
    this.requireReady();
    if (request.thread_id !== null) {
      throw new UnsupportedCapabilityError(
        "Meta Messenger/Instagram have no thread model",
      );
    }

    let text = request.text;
    let attachment: Record<string, unknown> | null = null;
    let quickReplies: Array<Record<string, unknown>> = [];
    let pollDraft: PollState | null = null;

    if (request.poll !== null) {
      if (
        request.media !== null ||
        request.template !== null ||
        request.quick_replies !== null
      ) {
        throw new BadRequestError(
          "a poll cannot be combined with media, a template, or custom quick replies",
        );
      }
      pollDraft = draftPollState(request.poll);
      const card = renderPollCard(pollDraft);
      text =
        text === null || text.trim() === ""
          ? card
          : `${text}\n\n${card}`.length <= MAX_MESSAGE_TEXT
            ? `${text}\n\n${card}`
            : card;
      quickReplies = this.pollQuickReplies(pollDraft);
    } else if (request.template !== null) {
      if (this.source === "instagram") {
        throw new UnsupportedCapabilityError(
          "Instagram Messaging does not support Messenger templates",
        );
      }
      if (request.media !== null) {
        throw new BadRequestError("a template cannot be combined with media");
      }
      if (request.quick_replies !== null) {
        throw new BadRequestError(
          "a template cannot be combined with quick replies",
        );
      }
      attachment = {
        type: "template",
        payload: request.template,
      };
    } else if (request.media !== null) {
      if (request.media.view_once) {
        throw new UnsupportedCapabilityError(
          "Meta does not expose view-once/disappearing sending through the Graph API",
        );
      }
      if (request.media.kind === "sticker") {
        throw new UnsupportedCapabilityError(
          "Meta Messenger/Instagram do not accept sticker sends through this API",
        );
      }
      if (request.quick_replies !== null) {
        throw new BadRequestError(
          "quick replies must be sent on a text message, not with media",
        );
      }
      attachment = await this.uploadOutgoingMedia(request);
    } else if (text === null || text.trim() === "") {
      throw new BadRequestError(
        "text, media, poll, or template is required",
      );
    }

    if (request.quick_replies !== null) {
      quickReplies = this.toQuickReplies(request.quick_replies);
    }

    const message: Record<string, unknown> = {};
    if (text !== null && text !== "") message["text"] = text.slice(0, MAX_MESSAGE_TEXT);
    if (attachment !== null) message["attachment"] = attachment;
    if (quickReplies.length > 0) message["quick_replies"] = quickReplies;
    if (request.reply_to !== null) {
      message["reply_to"] = { mid: request.reply_to };
    }
    if (
      message["text"] === undefined &&
      message["attachment"] === undefined
    ) {
      throw new BadRequestError("message is empty");
    }

    const body: Record<string, unknown> = {
      recipient: { id: request.remote_id },
      message,
    };
    if (this.source === "facebook") {
      body["messaging_type"] = "RESPONSE";
    }

    const response = await this.graph.sendMessage(
      this.requireActorId(),
      this.token(),
      body,
    );
    const timestamp = nowIso();
    this.recordOutgoing(request.remote_id, response.message_id, Date.now());

    if (pollDraft !== null && request.poll !== null) {
      this.polls.register(
        { ...request.poll, id: pollDraft.id },
        request.remote_id,
        response.message_id,
      );
    }

    return { remote_message_id: response.message_id, timestamp };
  }

  async edit(_request: EditRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "Meta Messenger/Instagram do not support editing sent messages",
    );
  }

  async delete(request: DeleteRequest): Promise<void> {
    this.requireReady();
    if (!request.for_everyone) {
      throw new UnsupportedCapabilityError(
        "Meta only exposes unsend (for everyone) for some message types",
      );
    }
    try {
      await this.graph.deleteMessage(
        request.message_remote_id,
        this.token(),
      );
    } catch (error) {
      if (error instanceof GraphApiError) {
        throw new UnsupportedCapabilityError(
          "Meta rejected the unsend request; deletes are partial",
        );
      }
      throw error;
    }
  }

  async leave(_request: LeaveRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "Meta Messenger/Instagram accounts cannot leave conversations through the Graph API",
    );
  }

  async read(request: ReadRequest): Promise<void> {
    this.requireReady();
    await this.graph.senderAction(this.requireActorId(), this.token(), {
      recipient: { id: request.remote_id },
      sender_action: "mark_seen",
    });
  }

  async typing(request: TypingRequest): Promise<void> {
    this.requireReady();
    await this.graph.senderAction(this.requireActorId(), this.token(), {
      recipient: { id: request.remote_id },
      sender_action: request.is_typing ? "typing_on" : "typing_off",
    });
  }

  async mute(_request: MuteRequest): Promise<MuteResult> {
    // The Graph API has no per-conversation mute setting; the server keeps
    // the mute local and shows that the platform did not apply it.
    return unsupportedSourceMute();
  }

  async react(request: ReactRequest): Promise<void> {
    this.requireReady();
    if (this.source === "facebook") {
      const reaction = request.remove
        ? "none"
        : (FACEBOOK_REACTIONS[request.emoji] ??
          (FACEBOOK_REACTION_NAMES.has(request.emoji)
            ? request.emoji
            : null));
      if (reaction === null) {
        throw new UnsupportedCapabilityError(
          "Messenger reactions support like, love, smile, wow, sad, angry, and dislike",
        );
      }
      await this.graph.senderAction(this.requireActorId(), this.token(), {
        recipient: { id: request.remote_id },
        sender_action: "react",
        payload: {
          message_id: request.message_remote_id,
          reaction,
        },
      });
      return;
    }

    if (request.remove) {
      await this.graph.senderAction(this.requireActorId(), this.token(), {
        recipient: { id: request.remote_id },
        sender_action: "unreact",
        payload: { message_id: request.message_remote_id },
      });
      return;
    }
    await this.graph.senderAction(this.requireActorId(), this.token(), {
      recipient: { id: request.remote_id },
      sender_action: "react",
      payload: {
        message_id: request.message_remote_id,
        reaction: request.emoji,
      },
    });
  }

  async vote(_request: VoteRequest): Promise<PollActionResult> {
    // Votes for local polls are owned by ppipac. The bridge records votes it
    // sees in the DM, but it never sends a vote to Meta (there is no API).
    return { local: true, synced_to_meta: false };
  }

  async closePoll(request: PollCloseRequest): Promise<PollActionResult> {
    if (request.message_remote_id !== null) {
      this.polls.closeByMessage(
        request.remote_id,
        request.message_remote_id,
      );
    }
    return { local: true, synced_to_meta: false };
  }

  /* ----------------------------------------------------------------------- */
  /* Webhook handling                                                        */
  /* ----------------------------------------------------------------------- */

  async handleWebhookEntry(entry: NormalizedEntry): Promise<void> {
    for (const event of entry.events) {
      try {
        await this.handleIncomingEvent(event);
      } catch (error) {
        this.logger.warn(
          {
            accountId: this.accountId,
            source: this.source,
            eventKind: event.kind,
            error: safeErrorMessage(error),
          },
          "failed to process Meta webhook event",
        );
      }
    }
  }

  private async handleIncomingEvent(event: IncomingEvent): Promise<void> {
    switch (event.kind) {
      case "message": {
        const pollUpdate = await this.maybeRecordVote(event);
        await this.emitIncomingMessage(event);
        if (pollUpdate !== null) {
          this.emitPollUpdate(
            pollUpdate.poll,
            event.chat_id,
            pollUpdate.message_remote_id,
            event.message_id,
          );
        }
        return;
      }
      case "reaction": {
        const poll = this.polls.findByMessage(
          event.chat_id,
          event.message_id,
        );
        if (poll !== null) {
          const voterName = await this.voterName(event.sender_id);
          const updated = this.polls.recordReactionVote(
            event.chat_id,
            event.message_id,
            event.sender_id,
            voterName,
            event.emoji,
            event.remove,
          );
          if (updated !== null) {
            this.emitPollUpdate(
              updated,
              event.chat_id,
              event.message_id,
              `${event.message_id}:${event.emoji}:${event.remove ? "remove" : "add"}`,
            );
          }
        }
        this.emitReaction(event);
        return;
      }
      case "read":
      case "delivery": {
        const ids =
          event.message_ids.length > 0
            ? event.message_ids
            : this.resolveOutgoing(event.chat_id, event.watermark_ms);
        if (ids.length > 0) {
          this.emitReceipt(
            event.chat_id,
            ids,
            event.kind === "read" ? "read" : "delivered",
            event.timestamp,
          );
        }
        return;
      }
      case "typing": {
        this.emit("typing", {
          chat_remote_id: event.chat_id,
          sender_remote_id: event.sender_id,
          is_typing: event.is_typing,
          timestamp: event.timestamp,
        }, makeEventId(
          this.accountId,
          "typing",
          `${event.chat_id}:${event.sender_id}:${event.timestamp}:${event.is_typing}`,
        ), event.timestamp);
        return;
      }
      case "delete": {
        this.emit("message_delete", {
          chat_remote_id: event.chat_id,
          message_remote_id: event.message_id,
          deleted_at: event.timestamp,
          ...(event.reason === null ? {} : { reason: event.reason }),
        }, makeEventId(
          this.accountId,
          "message_delete",
          `${event.chat_id}:${event.message_id}`,
        ), event.timestamp);
        return;
      }
    }
  }

  private async maybeRecordVote(
    event: IncomingMessage,
  ): Promise<{ poll: PollState; message_remote_id: string } | null> {
    if (event.direction !== "incoming") return null;
    const voterName = await this.voterName(event.sender_id);

    const quickReply = event.quick_reply_payload;
    if (quickReply !== null && quickReply.startsWith("ppipac-poll:")) {
      const rest = quickReply.slice("ppipac-poll:".length);
      const separator = rest.indexOf(":");
      if (separator > 0) {
        const pollId = rest.slice(0, separator);
        const optionId = rest.slice(separator + 1);
        const updated = this.polls.recordOptionVote(
          event.chat_id,
          pollId,
          event.sender_id,
          voterName,
          optionId,
        );
        if (updated !== null) {
          const messageId = this.polls.messageIdForPoll(updated.id);
          if (messageId !== null) {
            return { poll: updated, message_remote_id: messageId };
          }
        }
      }
    }

    if (event.text !== null) {
      if (event.reply_to !== null) {
        const poll = this.polls.findByMessage(
          event.chat_id,
          event.reply_to,
        );
        if (poll !== null) {
          const updated = this.polls.recordTextVote(
            event.chat_id,
            event.reply_to,
            event.sender_id,
            voterName,
            event.text,
          );
          if (updated !== null) {
            return {
              poll: updated,
              message_remote_id: event.reply_to,
            };
          }
        }
      }

      if (/^(?:\/|!)?vote\b/i.test(event.text.trim())) {
        const poll = this.polls.findOpenByChat(event.chat_id);
        if (poll !== null) {
          const messageId = this.polls.messageIdForPoll(poll.id);
          if (messageId !== null) {
            const updated = this.polls.recordTextVote(
              event.chat_id,
              messageId,
              event.sender_id,
              voterName,
              event.text,
            );
            if (updated !== null) {
              return { poll: updated, message_remote_id: messageId };
            }
          }
        }
      }
    }

    return null;
  }

  private async emitIncomingMessage(event: IncomingMessage): Promise<void> {
    const chatProfile = await this.profileFor(event.chat_id);
    const senderProfile =
      event.sender_id === event.chat_id
        ? chatProfile
        : await this.profileFor(event.sender_id);

    const chatTitle =
      chatProfile?.name ??
      chatProfile?.username ??
      (event.is_echo
        ? (this.displayName ?? event.chat_id)
        : event.chat_id);
    const chat: MessageChatRef = {
      remote_id: event.chat_id,
      title: chatTitle,
      kind: "direct",
      ...(chatProfile?.avatar_url === null ||
      chatProfile?.avatar_url === undefined
        ? {}
        : { avatar_url: chatProfile.avatar_url }),
    };
    const senderName =
      event.sender_id === this.remoteId
        ? (this.displayName ?? event.sender_id)
        : (senderProfile?.name ??
          senderProfile?.username ??
          event.sender_id);

    const rawMetadata: Record<string, unknown> = {
      platform: this.source,
      message_id: event.message_id,
      is_echo: event.is_echo,
      ...(event.ephemeral ? { ephemeral: true } : {}),
      ...(event.view_once ? { view_once: true } : {}),
      ...(event.quick_reply_payload === null
        ? {}
        : { quick_reply_payload: event.quick_reply_payload }),
    };

    const baseMessage = {
      sender_remote_id: event.sender_id,
      sender_name: senderName,
      ...(senderProfile?.avatar_url === null ||
      senderProfile?.avatar_url === undefined
        ? {}
        : { sender_avatar: senderProfile.avatar_url }),
      timestamp: event.timestamp,
      direction: event.direction,
      view_once: event.view_once,
      ...(event.reply_to === null
        ? {}
        : { reply_to_remote_id: event.reply_to }),
      status:
        event.direction === "incoming"
          ? ("delivered" as const)
          : ("sent" as const),
    };

    if (event.text !== null && event.text !== "") {
      this.emitMessage(
        chat,
        {
          ...baseMessage,
          remote_id: event.message_id,
          kind: "text",
          text: event.text,
        },
        rawMetadata,
        event.timestamp,
      );
    }

    let attachmentIndex = 0;
    for (const attachment of event.attachments) {
      const remoteId =
        event.text === null && attachmentIndex === 0
          ? event.message_id
          : `${event.message_id}:media:${attachmentIndex}`;
      attachmentIndex += 1;

      try {
        const downloaded = await downloadIncomingAttachment(attachment, {
          timeoutMs: this.config.mediaDownloadTimeoutMs,
          maxBytes: this.config.maxMediaBytes,
          allowedHosts: this.config.allowedMediaHosts,
        });
        const media = await this.server.uploadMedia(
          this.context.internalBaseUrl,
          this.accountId,
          {
            buffer: downloaded.buffer,
            kind: mediaKindForAttachment(attachment.type),
            mimeType: downloaded.contentType,
            fileName: downloaded.fileName,
            width: null,
            height: null,
            durationMs: null,
            viewOnce: event.view_once,
            ...(attachment.type === "voice"
              ? { voiceNote: true }
              : {}),
          },
        );
        this.emitMessage(
          chat,
          {
            ...baseMessage,
            remote_id: remoteId,
            kind: attachment.type === "voice" ? "voice" : media.kind,
            media,
          },
          {
            ...rawMetadata,
            attachment_type: attachment.type,
          },
          event.timestamp,
        );
      } catch (error) {
        this.logger.warn(
          {
            accountId: this.accountId,
            source: this.source,
            attachmentType: attachment.type,
            error: safeErrorMessage(error),
          },
          "failed to archive Meta attachment",
        );
        this.emitMessage(
          chat,
          {
            ...baseMessage,
            remote_id: `${remoteId}:unavailable`,
            kind: "text",
            text:
              attachment.type === "voice"
                ? "🎙 Voice message"
                : `[${attachment.type} attachment could not be archived]`,
          },
          {
            ...rawMetadata,
            attachment_type: attachment.type,
            attachment_error: true,
          },
          event.timestamp,
        );
      }
    }
  }

  private emitMessage(
    chat: MessageChatRef,
    message: BridgeMessage,
    rawMetadata: Record<string, unknown>,
    timestamp: string,
  ): void {
    const data: MessageEventData = {
      chat,
      message,
      raw_metadata: rawMetadata,
    };
    this.emit(
      "message",
      data,
      makeEventId(this.accountId, "message", message.remote_id),
      timestamp,
    );
  }

  private emitReaction(event: {
    chat_id: string;
    message_id: string;
    emoji: string;
    sender_id: string;
    remove: boolean;
    timestamp: string;
  }): void {
    this.emit(
      "reaction",
      {
        chat_remote_id: event.chat_id,
        message_remote_id: event.message_id,
        emoji: event.emoji,
        sender_remote_id: event.sender_id,
        timestamp: event.timestamp,
        ...(event.remove ? { remove: true } : {}),
      },
      makeEventId(
        this.accountId,
        "reaction",
        `${event.chat_id}:${event.message_id}:${event.sender_id}:${event.emoji}:${event.remove ? "remove" : "add"}`,
      ),
      event.timestamp,
    );
  }

  private emitReceipt(
    chatId: string,
    ids: string[],
    status: "sent" | "delivered" | "read",
    timestamp: string,
  ): void {
    const data: ReceiptEventData = {
      chat_remote_id: chatId,
      message_remote_ids: ids,
      status,
      timestamp,
    };
    this.emit(
      "receipt",
      data,
      makeEventId(
        this.accountId,
        "receipt",
        `${chatId}:${status}:${ids.join(",")}`,
      ),
      timestamp,
    );
  }

  private emitPollUpdate(
    poll: PollState,
    chatId: string,
    messageId: string,
    triggerKey: string,
  ): void {
    const data: PollEventData = {
      chat_remote_id: chatId,
      message_remote_id: messageId,
      poll,
    };
    this.emit(
      "poll_update",
      data,
      makeEventId(
        this.accountId,
        "poll_update",
        `${poll.id}:${triggerKey}`,
      ),
      nowIso(),
    );
  }

  /* ----------------------------------------------------------------------- */
  /* Helpers                                                                 */
  /* ----------------------------------------------------------------------- */

  protected setStatus(
    state: ConnectionState,
    remoteId: string | null,
    displayName: string | null,
    lastError: string | null,
    lastErrorCode: string | null = null,
    reportConnection = true,
  ): void {
    const updatedAt = nowIso();
    this.statusValue = {
      state,
      connected: state === "connected",
      source: this.source,
      remote_account_id: remoteId,
      display_name: displayName,
      last_error: lastError,
      ...(lastErrorCode === null ? {} : { last_error_code: lastErrorCode }),
      capabilities: cloneCapabilities(this.capabilities),
      updated_at: updatedAt,
    };
    try {
      this.callbacks.onStatus(this.status());
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "status callback failed",
      );
    }

    if (!reportConnection) return;
    const data: ConnectionEventData = {
      state,
      capabilities: cloneCapabilities(this.capabilities),
      ...(remoteId === null ? {} : { remote_account_id: remoteId }),
      ...(displayName === null ? {} : { display_name: displayName }),
      ...(lastError === null ? {} : { last_error: lastError }),
      ...(lastErrorCode === null ? {} : { last_error_code: lastErrorCode }),
    };
    this.emit(
      "connection",
      data,
      makeEventId(
        this.accountId,
        "connection",
        `${state}:${updatedAt}`,
      ),
      updatedAt,
    );
  }

  protected emit<T extends BridgeEventType>(
    type: T,
    data: BridgeEventDataMap[T],
    eventId: string,
    timestamp: string = nowIso(),
  ): void {
    this.callbacks.onEvent({ type, data } as BridgeEventPayload);
  }

  protected requireReady(): void {
    if (!this.running || !this.connected) {
      throw new BridgeUnavailableError("Meta account is not connected", 503);
    }
  }

  protected requireActorId(): string {
    const actorId =
      this.source === "facebook"
        ? this.credentialsValue.page_id
        : this.credentialsValue.ig_user_id;
    if (actorId === null) {
      throw new BridgeUnavailableError("Meta account id is not resolved");
    }
    return actorId;
  }

  protected token(): string {
    const token = credentialsToken(this.credentialsValue, this.source);
    if (token === "") {
      throw new BridgeUnavailableError("Meta access token is missing");
    }
    return token;
  }

  private async uploadOutgoingMedia(
    request: SendRequest,
  ): Promise<Record<string, unknown>> {
    const media = request.media;
    if (media === null) {
      throw new BadRequestError("media is required");
    }
    const fetched = await this.server.fetchMedia(
      this.context.internalBaseUrl,
      this.accountId,
      media.id,
    );
    const attachmentId = await this.graph.uploadAttachment(
      this.requireActorId(),
      this.token(),
      {
        buffer: fetched.buffer,
        mimeType: fetched.contentType,
        fileName: media.file_name,
      },
    );
    return {
      type: attachmentTypeFor(media.kind),
      payload: { attachment_id: attachmentId },
    };
  }

  private toQuickReplies(
    replies: QuickReply[],
  ): Array<Record<string, unknown>> {
    return replies.slice(0, MAX_QUICK_REPLIES).map((reply) => ({
      content_type: "text",
      title: reply.title.slice(0, 20),
      payload: reply.payload.slice(0, 1000),
      ...(reply.image_url === null ? {} : { image_url: reply.image_url }),
    }));
  }

  private pollQuickReplies(poll: PollState): Array<Record<string, unknown>> {
    return poll.options.slice(0, MAX_QUICK_REPLIES).map((option, index) => ({
      content_type: "text",
      title: `${index + 1}. ${option.text}`.slice(0, 20),
      payload: `ppipac-poll:${poll.id}:${option.id}`,
    }));
  }

  private recordOutgoing(
    chatId: string,
    messageId: string,
    timestampMs: number,
  ): void {
    const existing = this.outgoing.get(chatId) ?? [];
    existing.push({ id: messageId, timestamp_ms: timestampMs });
    if (existing.length > MAX_OUTGOING_PER_CHAT) {
      existing.splice(0, existing.length - MAX_OUTGOING_PER_CHAT);
    }
    this.outgoing.set(chatId, existing);
  }

  private resolveOutgoing(
    chatId: string,
    watermarkMs: number | null,
  ): string[] {
    if (watermarkMs === null) return [];
    const messages = this.outgoing.get(chatId);
    if (messages === undefined) return [];
    const ids: string[] = [];
    for (const message of messages) {
      if (message.timestamp_ms <= watermarkMs) ids.push(message.id);
    }
    return ids;
  }

  private async voterName(senderId: string): Promise<string | null> {
    if (senderId === this.remoteId) return this.displayName;
    const profile = await this.profileFor(senderId);
    return profile?.name ?? profile?.username ?? null;
  }

  private async profileFor(userId: string): Promise<Profile | null> {
    if (!this.credentialsValue.resolve_profiles) return null;
    const cached = this.profiles.get(userId);
    const now = Date.now();
    if (cached !== undefined && cached.expires_at_ms > now) {
      return cached.profile;
    }

    const fields =
      this.source === "instagram"
        ? "name,username,profile_pic"
        : "name,profile_pic";
    try {
      const node = await this.graph.getNode(userId, fields, this.token());
      const profile: Profile = {
        name: stringField(node, "name"),
        username: stringField(node, "username"),
        avatar_url: stringField(node, "profile_pic"),
      };
      this.profiles.set(userId, {
        profile,
        expires_at_ms: now + this.config.profileCacheTtlMs,
      });
      return profile;
    } catch (error) {
      this.logger.debug(
        {
          accountId: this.accountId,
          source: this.source,
          error: safeErrorMessage(error),
        },
        "Meta profile lookup failed",
      );
      this.profiles.set(userId, {
        profile: null,
        expires_at_ms: now + PROFILE_NEGATIVE_TTL_MS,
      });
      return null;
    }
  }
}

function attachmentTypeFor(kind: MediaKind): "image" | "video" | "audio" | "file" {
  switch (kind) {
    case "image":
    case "sticker":
      return "image";
    case "video":
      return "video";
    case "audio":
    case "voice":
      // Messenger has one audio attachment type; voice notes are sent as an
      // audio attachment like any other audio file.
      return "audio";
    case "document":
      return "file";
  }
}

/** Builds a deterministic echo message id without importing the mock graph. */
export function mockEchoMessageId(): string {
  return `mock-echo-${randomUUID()}`;
}
