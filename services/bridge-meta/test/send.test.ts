import { describe, expect, it } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { pollUuid } from "../src/meta/polls.js";
import { parseSendRequest } from "../src/requests.js";
import {
  BridgeUnavailableError,
  GraphApiError,
  UnsupportedCapabilityError,
} from "../src/errors.js";
import type {
  GraphAttachmentInput,
  GraphClient,
  GraphMessageResponse,
} from "../src/graph/client.js";
import { FacebookMessengerAdapter } from "../src/meta/facebook.js";
import { InstagramMessagingAdapter } from "../src/meta/instagram.js";
import type {
  AdapterSessionContext,
  MetaSession,
} from "../src/meta/session.js";
import type { ServerClient } from "../src/server-client.js";
import type {
  BridgeEventPayload,
  MediaRef,
  MetaStatus,
  PollInput,
  SendRequest,
} from "../src/types.js";
import {
  CHAT_ID,
  FACEBOOK_ACCOUNT_ID,
  IG_USER_ID,
  INSTAGRAM_ACCOUNT_ID,
  PAGE_ID,
  USER_ID,
  facebookCredentials,
  instagramCredentials,
  testConfig,
} from "./helpers.js";

interface SentCall {
  actorId: string;
  token: string;
  body: Record<string, unknown>;
}

class FakeGraph implements GraphClient {
  readonly sends: SentCall[] = [];
  readonly actions: SentCall[] = [];
  readonly uploads: GraphAttachmentInput[] = [];
  readonly deleted: string[] = [];
  private nextId = 1;

  async sendMessage(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<GraphMessageResponse> {
    this.sends.push({ actorId, token: accessToken, body });
    return {
      message_id: `mid-out-${this.nextId++}`,
      recipient_id: CHAT_ID,
    };
  }

  async senderAction(
    actorId: string,
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<void> {
    this.actions.push({ actorId, token: accessToken, body });
  }

  async uploadAttachment(
    _actorId: string,
    _accessToken: string,
    input: GraphAttachmentInput,
  ): Promise<string> {
    this.uploads.push(input);
    return `attachment-${this.uploads.length}`;
  }

  async deleteMessage(messageId: string): Promise<void> {
    this.deleted.push(messageId);
  }

  async getNode(
    nodeId: string,
    _fields: string,
  ): Promise<Record<string, unknown>> {
    return {
      id: nodeId,
      name: nodeId === PAGE_ID ? "Fake Facebook Page" : "Fake Instagram User",
      username: "fake_user",
      profile_pic: null,
    };
  }
}

function fakeServer(): ServerClient {
  return {
    async fetchMedia() {
      return {
        buffer: Buffer.from("image-bytes"),
        contentType: "image/png",
      };
    },
    async uploadMedia(
      _baseUrl,
      _userId,
      input,
    ): Promise<MediaRef> {
      return {
        id: "media-in-1",
        kind: input.kind,
        mime_type: input.mimeType,
        file_name: input.fileName,
        size_bytes: input.buffer.byteLength,
        width: null,
        height: null,
        duration_ms: null,
        thumbnail_available: false,
      };
    },
  };
}

function makeSession(
  adapter: FacebookMessengerAdapter | InstagramMessagingAdapter,
  source: "facebook" | "instagram",
  accountId: string,
  credentialsRaw: Record<string, unknown>,
): {
  session: MetaSession;
  events: BridgeEventPayload[];
  statuses: MetaStatus[];
} {
  const config = testConfig({ mockBridges: false });
  const events: BridgeEventPayload[] = [];
  const statuses: MetaStatus[] = [];
  const context: AdapterSessionContext = {
    accountId,
    userId: USER_ID,
    source,
    eventUrl: "http://127.0.0.1:9/events",
    internalBaseUrl: "http://127.0.0.1:9",
    credentials: parseCredentials(credentialsRaw, config),
    config,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
    server: fakeServer(),
    callbacks: {
      onEvent: (event) => events.push(event),
      onStatus: (status) => statuses.push(status),
    },
  };
  return { session: adapter.createSession(context), events, statuses };
}

function textRequest(
  overrides: Partial<SendRequest> = {},
): SendRequest {
  return {
    remote_id: CHAT_ID,
    kind: "text",
    text: "hello",
    media: null,
    poll: null,
    reply_to: null,
    thread_id: null,
    quick_replies: null,
    template: null,
    ...overrides,
  };
}

const POLL: PollInput = {
  id: "local-poll-1",
  question: "Lunch?",
  options: [
    { id: "opt-1", text: "Pizza" },
    { id: "opt-2", text: "Sushi" },
  ],
  multiple: false,
  anonymous: false,
  expires_at: null,
  closed: false,
  native: false,
  totals: [],
};

describe("Meta send request parsing", () => {
  it("accepts kind:voice and the voice_note media flag", () => {
    const parsed = parseSendRequest({
      remote_id: CHAT_ID,
      kind: "voice",
      text: null,
      media: {
        id: "media-voice",
        kind: "voice",
        mime_type: "audio/ogg",
        file_name: "voice.ogg",
        view_once: false,
        voice_note: true,
        duration_ms: 3_400,
      },
    });
    expect(parsed.kind).toBe("voice");
    expect(parsed.media).toMatchObject({
      kind: "voice",
      voice_note: true,
      duration_ms: 3_400,
    });

    const plain = parseSendRequest({
      remote_id: CHAT_ID,
      kind: "audio",
      text: null,
      media: {
        id: "media-audio",
        kind: "audio",
        mime_type: "audio/mpeg",
        file_name: "song.mp3",
        view_once: false,
        voice_note: false,
      },
    });
    expect(plain.media).toMatchObject({ kind: "audio", voice_note: false });
  });
});

describe("Facebook Messenger send adapter", () => {
  it("starts, sends text, and records the remote id", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({
      graphFactory: () => graph,
    });
    const { session, statuses } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );

    await session.start();
    expect(session.status()).toMatchObject({
      state: "connected",
      connected: true,
      remote_account_id: PAGE_ID,
      display_name: "Fake Facebook Page",
    });
    expect(statuses.at(-1)?.state).toBe("connected");

    const result = await session.send(textRequest());
    expect(result.remote_message_id).toBe("mid-out-1");
    expect(graph.sends[0]).toMatchObject({
      actorId: PAGE_ID,
      body: {
        recipient: { id: CHAT_ID },
        messaging_type: "RESPONSE",
        message: { text: "hello" },
      },
    });
  });

  it("reports transient vs permanent last_error_code when start fails", async () => {
    const failures: Array<{ error: Error; code: string }> = [
      {
        error: new GraphApiError(0, null, null),
        code: "temporarily_unavailable",
      },
      { error: new GraphApiError(503, null, null), code: "temporarily_unavailable" },
      { error: new GraphApiError(429, null, null), code: "rate_limited" },
      { error: new GraphApiError(400, 190, null), code: "login_required" },
      { error: new GraphApiError(401, null, null), code: "login_required" },
      { error: new GraphApiError(400, 100, null), code: "bridge_error" },
      {
        error: new BridgeUnavailableError("Meta access token is missing"),
        code: "bridge_error",
      },
      {
        error: new BridgeUnavailableError("Meta is temporarily unavailable", 503),
        code: "temporarily_unavailable",
      },
    ];
    for (const failure of failures) {
      const graph = new FakeGraph();
      graph.getNode = async () => {
        throw failure.error;
      };
      const adapter = new FacebookMessengerAdapter({
        graphFactory: () => graph,
      });
      const { session, statuses, events } = makeSession(
        adapter,
        "facebook",
        FACEBOOK_ACCOUNT_ID,
        facebookCredentials(),
      );

      await session.start();

      expect(session.status()).toMatchObject({
        state: "error",
        connected: false,
        last_error_code: failure.code,
        last_error: expect.any(String),
      });
      expect(statuses.at(-1)).toMatchObject({
        state: "error",
        last_error_code: failure.code,
      });
      const connection = events
        .filter((event) => event.type === "connection")
        .at(-1);
      expect(connection?.data).toMatchObject({
        state: "error",
        last_error_code: failure.code,
      });
    }
  });

  it("uploads outgoing media and sends an attachment", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await session.send(
      textRequest({
        text: null,
        media: {
          id: "media-1",
          kind: "image",
          mime_type: "image/png",
          file_name: "photo.png",
          view_once: false,
        },
      }),
    );

    expect(graph.uploads).toHaveLength(1);
    expect(graph.sends[0]?.body["message"]).toMatchObject({
      attachment: {
        type: "image",
        payload: { attachment_id: "attachment-1" },
      },
    });
  });

  it("sends voice notes and plain audio as Messenger audio attachments", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await session.send(
      textRequest({
        kind: "voice",
        text: null,
        media: {
          id: "media-voice",
          kind: "voice",
          mime_type: "audio/ogg",
          file_name: "voice.ogg",
          view_once: false,
          voice_note: true,
        },
      }),
    );
    expect(graph.sends[0]?.body["message"]).toMatchObject({
      attachment: { type: "audio", payload: { attachment_id: "attachment-1" } },
    });

    await session.send(
      textRequest({
        kind: "audio",
        text: null,
        media: {
          id: "media-audio",
          kind: "audio",
          mime_type: "audio/mpeg",
          file_name: "song.mp3",
          view_once: false,
          voice_note: false,
        },
      }),
    );
    expect(graph.sends[1]?.body["message"]).toMatchObject({
      attachment: { type: "audio", payload: { attachment_id: "attachment-2" } },
    });
  });

  it("sends quick replies and templates", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await session.send(
      textRequest({
        quick_replies: [
          { title: "Yes", payload: "yes", image_url: null },
          { title: "No", payload: "no", image_url: null },
        ],
      }),
    );
    expect(graph.sends[0]?.body["message"]).toMatchObject({
      text: "hello",
      quick_replies: [
        { content_type: "text", title: "Yes", payload: "yes" },
        { content_type: "text", title: "No", payload: "no" },
      ],
    });

    await session.send(
      textRequest({
        text: null,
        quick_replies: null,
        template: {
          template_type: "button",
          text: "Choose",
          buttons: [{ type: "postback", title: "Go", payload: "GO" }],
        },
      }),
    );
    expect(graph.sends[1]?.body["message"]).toMatchObject({
      attachment: {
        type: "template",
        payload: { template_type: "button" },
      },
    });
  });

  it("sends a readable local poll card with quick replies", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await session.send(
      textRequest({ text: null, poll: POLL }),
    );

    const message = graph.sends[0]?.body["message"] as Record<string, unknown>;
    expect(message["text"]).toContain("ppipac local poll");
    expect(message["text"]).toContain("1. Pizza");
    expect(message["text"]).toContain("never synced to Meta");
    expect(message["quick_replies"]).toMatchObject([
      { payload: `ppipac-poll:${pollUuid("local-poll-1")}:opt-1` },
      { payload: `ppipac-poll:${pollUuid("local-poll-1")}:opt-2` },
    ]);
  });

  it("maps reactions, sender actions, reads, and deletes", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await session.react({
      remote_id: CHAT_ID,
      message_remote_id: "mid-1",
      emoji: "❤️",
      remove: false,
    });
    expect(graph.actions[0]?.body).toMatchObject({
      sender_action: "react",
      payload: { message_id: "mid-1", reaction: "love" },
    });

    await session.typing({ remote_id: CHAT_ID, is_typing: true });
    expect(graph.actions[1]?.body).toMatchObject({
      sender_action: "typing_on",
    });

    await session.read({
      remote_id: CHAT_ID,
      message_remote_ids: ["mid-1"],
    });
    expect(graph.actions[2]?.body).toMatchObject({
      sender_action: "mark_seen",
    });

    await session.delete({
      remote_id: CHAT_ID,
      message_remote_id: "mid-1",
      for_everyone: true,
    });
    expect(graph.deleted).toEqual(["mid-1"]);

    await expect(
      session.edit({
        remote_id: CHAT_ID,
        message_remote_id: "mid-1",
        text: "edited",
      }),
    ).rejects.toBeInstanceOf(UnsupportedCapabilityError);
  });

  it("rejects unknown Messenger reaction emoji instead of faking one", async () => {
    const graph = new FakeGraph();
    const adapter = new FacebookMessengerAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "facebook",
      FACEBOOK_ACCOUNT_ID,
      facebookCredentials(),
    );
    await session.start();

    await expect(
      session.react({
        remote_id: CHAT_ID,
        message_remote_id: "mid-1",
        emoji: "🦄",
        remove: false,
      }),
    ).rejects.toBeInstanceOf(UnsupportedCapabilityError);
  });
});

describe("Instagram Messaging send adapter", () => {
  it("starts and sends text with the Instagram user id", async () => {
    const graph = new FakeGraph();
    const adapter = new InstagramMessagingAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "instagram",
      INSTAGRAM_ACCOUNT_ID,
      instagramCredentials(),
    );
    await session.start();
    expect(session.status()).toMatchObject({
      state: "connected",
      remote_account_id: IG_USER_ID,
      display_name: "Fake Instagram User",
    });

    await session.send(textRequest({ text: "ig hello" }));
    expect(graph.sends[0]).toMatchObject({
      actorId: IG_USER_ID,
      body: {
        recipient: { id: CHAT_ID },
        message: { text: "ig hello" },
      },
    });
    expect(graph.sends[0]?.body["messaging_type"]).toBeUndefined();
  });

  it("uses raw emoji reactions and unreact", async () => {
    const graph = new FakeGraph();
    const adapter = new InstagramMessagingAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "instagram",
      INSTAGRAM_ACCOUNT_ID,
      instagramCredentials(),
    );
    await session.start();

    await session.react({
      remote_id: CHAT_ID,
      message_remote_id: "mid-1",
      emoji: "🔥",
      remove: false,
    });
    expect(graph.actions[0]?.body).toMatchObject({
      sender_action: "react",
      payload: { message_id: "mid-1", reaction: "🔥" },
    });

    await session.react({
      remote_id: CHAT_ID,
      message_remote_id: "mid-1",
      emoji: "",
      remove: true,
    });
    expect(graph.actions[1]?.body).toMatchObject({
      sender_action: "unreact",
      payload: { message_id: "mid-1" },
    });
  });

  it("accepts an optional bounded client_id on sends", () => {
    const withKey = parseSendRequest({
      remote_id: CHAT_ID,
      kind: "text",
      text: "hello",
      client_id: "  client-1  ",
    });
    expect(withKey.client_id).toBe("client-1");
    const withoutKey = parseSendRequest({
      remote_id: CHAT_ID,
      kind: "text",
      text: "hello",
    });
    expect(withoutKey.client_id).toBeUndefined();
    expect(() =>
      parseSendRequest({
        remote_id: CHAT_ID,
        kind: "text",
        text: "hello",
        client_id: "x".repeat(201),
      }),
    ).toThrow(/client_id is too long/);
  });

  it("refuses Messenger templates", async () => {
    const graph = new FakeGraph();
    const adapter = new InstagramMessagingAdapter({ graphFactory: () => graph });
    const { session } = makeSession(
      adapter,
      "instagram",
      INSTAGRAM_ACCOUNT_ID,
      instagramCredentials(),
    );
    await session.start();

    await expect(
      session.send(
        textRequest({
          text: null,
          template: { template_type: "button" },
        }),
      ),
    ).rejects.toBeInstanceOf(UnsupportedCapabilityError);
  });
});

describe("Native poll and vote request parsing", () => {
  it("accepts a native poll on send and parses vote poll metadata", async () => {
    const { parseVoteRequest } = await import("../src/requests.js");
    const sent = parseSendRequest({
      remote_id: CHAT_ID,
      kind: "poll",
      text: "Lunch?",
      poll: {
        id: "poll-1",
        question: "Lunch?",
        options: [
          { id: "opt-1", text: "Pizza" },
          { id: "opt-2", text: "Sushi" },
        ],
        multiple: false,
        anonymous: false,
        expires_at: null,
        closed: false,
        native: true,
        totals: [],
      },
    });
    expect(sent.poll).toMatchObject({
      id: "poll-1",
      question: "Lunch?",
      native: true,
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "opt-2", text: "Sushi" },
      ],
    });

    const vote = parseVoteRequest({
      remote_id: CHAT_ID,
      message_remote_id: "poll-msg-1",
      option_ids: ["opt-2"],
      option_texts: ["Sushi"],
      poll_id: "poll-1",
      poll_timestamp_ms: 1_700_000_000_000,
    });
    expect(vote).toEqual({
      remote_id: CHAT_ID,
      message_remote_id: "poll-msg-1",
      option_ids: ["opt-2"],
      option_texts: ["Sushi"],
      poll_id: "poll-1",
      poll_timestamp_ms: 1_700_000_000_000,
    });
  });
});
