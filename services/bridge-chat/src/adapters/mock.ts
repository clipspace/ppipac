import { BadRequestError, NotFoundError, UnsupportedError } from "../errors.js";
import type {
  BridgeMessage,
  BridgeEventDataMap,
  ChatRef,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  DirectorySearchRequest,
  DirectorySearchResult,
  MediaKind,
  MediaRef,
  MuteRequest,
  MuteResult,
  Poll,
  SendRequest,
  SendResult,
  Source,
} from "../types.js";
import { CAPABILITIES } from "../types.js";
import {
  applyVote,
  closePoll,
  emptyPoll,
  normalizePollInput,
} from "../polls.js";
import { nowRfc3339 } from "../util.js";
import { BaseChatSession, boundedLimit, chatRef, makeDirectChatInfo, makeDirectoryContact, type AdapterContext, type ChatAdapter } from "./base.js";

/**
 * Deterministic in-process adapter used when MOCK_BRIDGES=1.
 *
 * It implements the full protocol surface so the server, UI, and event
 * pipeline can be exercised without any tokens. It is explicitly a test
 * double: votes are simulated by a mock human, not by a bot.
 */
export class MockAdapter implements ChatAdapter {
  constructor(readonly source: Source) {}

  createSession(context: AdapterContext): BaseChatSession {
    return new MockSession(context);
  }
}

export class MockSession extends BaseChatSession {
  private counter = 0;
  private readonly polls = new Map<string, Poll>();
  private readonly chat: ChatRef;

  constructor(context: AdapterContext) {
    super(context);
    this.chat = chatRef(`mock-${context.source}-chat`, `Mock ${context.source}`, "group");
  }

  async start(): Promise<void> {
    if (this.state === "connected") return;
    this.stopped = false;
    this.setConnecting();
    this.setConnected(`mock-${this.context.source}-bot`, `Mock ${this.context.source}`);
    this.context.emit("chat", {
      remote_id: this.chat.remote_id,
      title: this.chat.title,
      kind: this.chat.kind,
      last_message_at: nowRfc3339(),
    });
    const welcome: BridgeMessage = {
      remote_id: this.nextId("in"),
      sender_remote_id: `mock-${this.context.source}-human`,
      sender_name: "Mock Human",
      timestamp: nowRfc3339(),
      direction: "incoming",
      kind: "text",
      text: `Mock ${this.context.source} bridge connected.`,
      media: null,
      reply_to_remote_id: null,
      thread_id: null,
      mentions: [],
      poll: null,
      status: null,
      historical: false,
      voice_duration_ms: null,
      waveform: null,
      view_once: false,
      ephemeral: false,
      expires_at: null,
    };
    this.context.emit("message", {
      chat: this.chat,
      message: welcome,
      raw_metadata: { mock: true },
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.setDisconnected();
  }

  override async send(request: SendRequest): Promise<SendResult> {
    const id = this.nextId("out");
    const timestamp = nowRfc3339();
    const chat = this.chatRef(request.remote_id);

    if (request.kind === "poll" && request.poll != null) {
      const input = normalizePollInput(request.poll, id);
      const poll = emptyPoll(
        input,
        CAPABILITIES[this.context.source].native_polls,
        input.id,
      );
      this.polls.set(id, poll);
      this.context.emit("poll", {
        chat_remote_id: chat.remote_id,
        message_remote_id: id,
        poll,
        thread_id: request.thread_id ?? null,
      });
      this.context.emit("message", {
        chat,
        message: this.outgoing(request, id, timestamp, null, poll),
        raw_metadata: { mock: true },
      });
      return { remote_message_id: id, timestamp };
    }

    const media = request.media === null || request.media === undefined
      ? null
      : this.mockMedia(request.media);
    this.context.emit("message", {
      chat,
      message: this.outgoing(request, id, timestamp, media, null),
      raw_metadata: { mock: true },
    });
    return { remote_message_id: id, timestamp };
  }

  override async edit(request: {
    remote_id: string;
    message_remote_id: string;
    text: string;
  }): Promise<void> {
    this.context.emit("message_update", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      text: request.text,
      edited_at: nowRfc3339(),
    });
  }

  override async delete(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    this.context.emit("message_delete", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      deleted_at: nowRfc3339(),
      reason: "mock_delete",
    });
  }

  override async leave(_request: { remote_id: string }): Promise<void> {
    // The mock has no remote server to leave; the server hides the chat.
  }

  override async read(request: {
    remote_id: string;
    message_remote_ids?: string[];
    timestamp?: string | null;
  }): Promise<void> {
    this.context.emit("receipt", {
      chat_remote_id: request.remote_id,
      message_remote_ids: request.message_remote_ids ?? [],
      sender_remote_id: `mock-${this.context.source}-human`,
      status: "read",
      timestamp: nowRfc3339(),
    });
  }

  override async typing(request: { remote_id: string; is_typing: boolean }): Promise<void> {
    this.context.emit("typing", {
      chat_remote_id: request.remote_id,
      sender_remote_id: `mock-${this.context.source}-bot`,
      is_typing: request.is_typing,
      timestamp: nowRfc3339(),
    });
  }

  override async react(request: {
    remote_id: string;
    message_remote_id: string;
    emoji: string;
    remove?: boolean;
  }): Promise<void> {
    this.context.emit("reaction", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      emoji: request.emoji,
      sender_remote_id: `mock-${this.context.source}-bot`,
      timestamp: nowRfc3339(),
      remove: request.remove === true,
      from_me: true,
    });
  }

  override async vote(request: {
    remote_id: string;
    message_remote_id: string;
    option_ids: string[];
  }): Promise<void> {
    const poll = this.polls.get(request.message_remote_id);
    if (poll === undefined) throw new BadRequestError("mock poll not found");
    if (poll.closed) throw new BadRequestError("mock poll is closed");
    const selected = poll.multiple ? request.option_ids : request.option_ids.slice(0, 1);
    const updated = applyVote(
      poll,
      `mock-${this.context.source}-human`,
      selected,
      "Mock Human",
    );
    this.polls.set(request.message_remote_id, updated);
    this.context.emit("poll_update", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      poll: updated,
    });
  }

  override async closePoll(request: {
    remote_id: string;
    message_remote_id: string;
  }): Promise<void> {
    const poll = this.polls.get(request.message_remote_id);
    if (poll === undefined) throw new BadRequestError("mock poll not found");
    const closed = closePoll(poll);
    this.polls.set(request.message_remote_id, closed);
    this.context.emit("poll_update", {
      chat_remote_id: request.remote_id,
      message_remote_id: request.message_remote_id,
      poll: closed,
    });
  }

  override async mute(request: MuteRequest): Promise<MuteResult> {
    return { applied: true, platform_mode: request.mode };
  }

  override async searchDirectory(
    request: DirectorySearchRequest,
  ): Promise<DirectorySearchResult> {
    const limit = boundedLimit(request.limit);
    const source = this.context.source;
    const all: DirectoryContact[] = [
      makeDirectoryContact({
        remote_id: `mock-${source}-direct-alice`,
        user_id: `mock-${source}-alice`,
        title: "Mock Alice",
        username: "alice",
        existing_chat: true,
      }),
      makeDirectoryContact({
        user_id: `mock-${source}-bob`,
        title: "Mock Bob",
        username: "bob",
      }),
    ];
    const needle = request.q.trim().toLowerCase();
    if (needle === "") {
      // Empty query returns only existing direct peers that are send-ready.
      return {
        contacts: all
          .filter((contact) => contact.existing_chat === true && contact.remote_id !== undefined)
          .slice(0, limit),
      };
    }
    const contacts = all.filter(
      (contact) =>
        contact.title.toLowerCase().includes(needle) ||
        (contact.username ?? "").toLowerCase().includes(needle) ||
        (contact.user_id ?? "").toLowerCase().includes(needle),
    );
    return { contacts: contacts.slice(0, limit) };
  }

  override async resolveDirectChat(request: DirectChatRequest): Promise<DirectChatResult> {
    if (
      request.phone !== undefined &&
      request.remote_id === undefined &&
      request.user_id === undefined &&
      request.username === undefined
    ) {
      throw new UnsupportedError("mock does not support phone number lookup");
    }
    if (request.remote_id !== undefined) {
      return {
        chat: makeDirectChatInfo({
          remote_id: request.remote_id,
          title: request.title ?? request.username ?? "Mock Direct",
          username: request.username,
          phone: request.phone,
        }),
        created: false,
      };
    }
    const raw = request.username ?? request.user_id ?? request.phone;
    if (raw === undefined) {
      throw new NotFoundError("mock contact not found");
    }
    const safe = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 64);
    const remoteId = request.remote_id ?? `mock-${this.context.source}-direct-${safe}`;
    return {
      chat: makeDirectChatInfo({
        remote_id: remoteId,
        title: request.title ?? request.username ?? `Mock ${this.context.source} ${raw}`,
        username: request.username,
        phone: request.phone,
      }),
      created: true,
    };
  }

  private outgoing(
    request: SendRequest,
    id: string,
    timestamp: string,
    media: MediaRef | null,
    poll: Poll | null,
  ): BridgeMessage {
    const kind: BridgeMessage["kind"] = poll !== null ? "poll" : media?.kind ?? request.kind;
    return {
      remote_id: id,
      sender_remote_id: `mock-${this.context.source}-bot`,
      sender_name: `Mock ${this.context.source}`,
      timestamp,
      direction: "outgoing",
      kind,
      text: request.text ?? poll?.question ?? null,
      media,
      reply_to_remote_id: request.reply_to ?? null,
      thread_id: request.thread_id ?? null,
      mentions: [],
      poll,
      status: "sent",
      historical: false,
      voice_duration_ms: media?.duration_ms ?? request.media?.duration_ms ?? null,
      waveform: request.media?.waveform ?? null,
      view_once: request.view_once === true,
      ephemeral: request.ephemeral === true,
      expires_at: null,
    };
  }

  private mockMedia(media: NonNullable<SendRequest["media"]>): MediaRef {
    const kind: MediaKind = media.kind ?? "document";
    return {
      id: media.id,
      kind,
      mime_type: media.mime_type ?? "application/octet-stream",
      file_name: media.file_name ?? null,
      size_bytes: 0,
      width: null,
      height: null,
      duration_ms: media.duration_ms ?? null,
      thumbnail_available: false,
    };
  }

  private chatRef(remoteId: string): ChatRef {
    return remoteId === this.chat.remote_id
      ? this.chat
      : chatRef(remoteId, `Mock ${this.context.source}`, "group");
  }

  private nextId(direction: "in" | "out"): string {
    this.counter += 1;
    return `mock-${this.context.source}-${direction}-${this.counter}`;
  }
}

/** Small helper for tests that need a typed event payload. */
export type MockEvent<T extends keyof BridgeEventDataMap> = BridgeEventDataMap[T];
