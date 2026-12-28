//Co-created by ai DeepSeek V4.1 Flash 1017
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decryptPollVote, proto, type WAMessage, type WAMessageKey } from "baileys";
import { describe, expect, it } from "vitest";

import type { BridgeConfig } from "../src/config.js";
import type { LoggerLike } from "../src/events.js";
import {
  emptyPoll,
  normalizePollInput,
  optionHash,
  optionHashBytes,
  votersFromBallots,
  withCountsPartial,
} from "../src/polls.js";
import type { ServerClient } from "../src/server-client.js";
import type { BridgePoll, EventEnvelope } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import {
  BaileysWhatsAppAdapter,
  POLL_PERSIST_MAX_BYTES,
  withHiddenPollParticipants,
} from "../src/whatsapp/baileys.js";
import {
  POLL_VOTE_IV_BYTES,
  decryptHistoryVotes,
  encryptPollBallot,
} from "../src/whatsapp/poll-vote.js";
import { testConfig, waitFor } from "./helpers.js";

const USER_ID = "2f1c0000-0000-4000-8000-000000000050";
const ME = "15551234567@s.whatsapp.net";
const CREATOR = "15550001111@s.whatsapp.net";
const GROUP = "1203630@g.us";
const POLL_ID = "wa-poll-1";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

const server: ServerClient = {
  getCreds: async () => null,
  saveCreds: async () => {},
  deleteCreds: async () => {},
  fetchMedia: async () => {
    throw new Error("the vote path never fetches media");
  },
  uploadMedia: async () => {
    throw new Error("the vote path never uploads media");
  },
  listMissingMedia: async () => [],
};

function makeSession(
  serverOverride: ServerClient = server,
  configOverrides: Partial<BridgeConfig> = {},
  loggerOverride: LoggerLike = logger,
) {
  const events: EventEnvelope[] = [];
  const context: SessionContext = {
    userId: USER_ID,
    internalBaseUrl: "http://127.0.0.1:9/internal",
    config: testConfig(configOverrides),
    logger: loggerOverride,
    server: serverOverride,
    callbacks: {
      onQr: () => {},
      onPairingCode: () => {},
      onStatus: () => {},
      onEvent: (event) => {
        events.push(event as EventEnvelope);
      },
      onDisconnect: () => {},
    },
  };
  return { session: new BaileysWhatsAppAdapter().createSession(context), events };
}

interface RelayCall {
  jid: string;
  message: proto.IMessage;
  options: unknown;
}

interface FakeSocket {
  user: { id: string; lid?: string; name?: string };
  sendMessage?: (
    jid: string,
    content: unknown,
    options: unknown,
  ) => Promise<WAMessage>;
  relayMessage(
    jid: string,
    message: proto.IMessage,
    options: unknown,
  ): Promise<string>;
  groupMetadata(jid: string): Promise<{ subject: string }>;
  historyRequests: Array<{
    count: number;
    key: WAMessageKey;
    timestampMs: number;
  }>;
  fetchMessageHistory(
    count: number,
    key: WAMessageKey,
    timestampMs: number,
  ): Promise<string>;
  resendRequests: WAMessageKey[];
  requestPlaceholderResend(key: WAMessageKey): Promise<string>;
  calls: RelayCall[];
}

function fakeSocket(): FakeSocket {
  const calls: RelayCall[] = [];
  const historyRequests: FakeSocket["historyRequests"] = [];
  const resendRequests: WAMessageKey[] = [];
  return {
    // Baileys normalizes the device suffix away when it derives our JID.
    user: { id: "15551234567:12@s.whatsapp.net" },
    calls,
    historyRequests,
    resendRequests,
    relayMessage: async (jid, message, options) => {
      calls.push({ jid, message, options });
      return `relay-${calls.length}`;
    },
    groupMetadata: async () => ({ subject: "Lunch club" }),
    fetchMessageHistory: async (count, key, timestampMs) => {
      historyRequests.push({ count, key, timestampMs });
      return `history-${historyRequests.length}`;
    },
    requestPlaceholderResend: async (key) => {
      resendRequests.push(key);
      return `resend-${resendRequests.length}`;
    },
  };
}

function fixturePoll(): BridgePoll {
  return emptyPoll(
    normalizePollInput({ question: "Lunch?", options: ["Pizza", "Sushi"] }, POLL_ID),
    { id: POLL_ID, native: true },
  );
}

interface PollStateForTest {
  poll: BridgePoll;
  messageId: string;
  chatId: string;
  creatorJid: string;
  key: WAMessageKey;
  encKey: Uint8Array | null;
  partial: boolean;
  createdAtMs: number | null;
  ballots: Map<string, string[]>;
  voterNames?: Map<string, string>;
}

interface SessionInternals {
  sock: FakeSocket | null;
  polls: Map<string, PollStateForTest>;
  pendingPollBallots: Map<string, unknown[]>;
  contactNames: Map<string, string>;
  chatTitles: Map<string, string>;
  keyStore: { readState(name: string): unknown } | null;
  pollFileDirty: boolean;
  pollFileTimer: ReturnType<typeof setTimeout> | null;
  persistPoll(state: PollStateForTest): void;
  ensureAuthState(): Promise<unknown>;
  flushCreds(): Promise<void>;
  flushPollStateFile(): Promise<void>;
  markPollTalliesPartial(): void;
  wipeCreds(): Promise<void>;
  handleHistory(history: {
    chats: never[];
    contacts: never[];
    messages: WAMessage[];
  }): Promise<void>;
  handleMessagesUpsert(event: {
    messages: WAMessage[];
    type: "append" | "notify";
  }): Promise<void>;
}

/** Install a fake socket and a poll whose creation message the bridge cached. */
function seedPoll(
  session: unknown,
  options: { encKey?: Uint8Array | null; partial?: boolean } = {},
) {
  const internals = session as SessionInternals;
  const sock = fakeSocket();
  internals.sock = sock;
  const partial = options.partial === true;
  const state: PollStateForTest = {
    poll: withCountsPartial(fixturePoll(), partial),
    messageId: POLL_ID,
    chatId: GROUP,
    creatorJid: CREATOR,
    key: {
      remoteJid: GROUP,
      fromMe: false,
      id: POLL_ID,
      participant: CREATOR,
    },
    encKey:
      options.encKey === undefined
        ? new Uint8Array(createHash("sha256").update("secret").digest())
        : options.encKey,
    partial,
    createdAtMs: 1_700_000_000_000,
    ballots: new Map(),
  };
  internals.polls.set(POLL_ID, state);
  return { state, sock };
}

describe("poll creation visibility", () => {
  it("defaults a poll created here to public votes", () => {
    const poll = fixturePoll();
    expect(poll.anonymous).toBe(false);
    const voter = "15550002222@s.whatsapp.net";
    expect(
      votersFromBallots(poll, new Map([[voter, ["opt-1"]]])),
    ).toEqual([{ id: voter, options: ["opt-1"] }]);
  });

  it("patches hideParticipantName only for an explicit anonymous poll", () => {
    const secret = new Uint8Array(32);
    const content: proto.IMessage = {
      pollCreationMessageV3: {
        name: "Lunch?",
        options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
        selectableOptionsCount: 1,
      },
      messageContextInfo: { messageSecret: secret },
    };
    const hidden = withHiddenPollParticipants(content);
    expect(hidden.pollCreationMessageV3?.hideParticipantName).toBe(true);
    // The source message is not mutated.
    expect(content.pollCreationMessageV3?.hideParticipantName).toBeUndefined();

    const multi = withHiddenPollParticipants({
      pollCreationMessage: {
        name: "Pick any",
        options: [{ optionName: "A" }, { optionName: "B" }],
        selectableOptionsCount: 0,
      },
    });
    expect(multi.pollCreationMessage?.hideParticipantName).toBe(true);
  });
});

describe("poll ballot wire shape", () => {
  it("hashes options with the full 32-byte SHA-256 WhatsApp expects", () => {
    const full = createHash("sha256").update("Pizza").digest();
    expect(optionHashBytes("Pizza")).toEqual(new Uint8Array(full));
    expect(optionHash("Pizza")).toBe(full.toString("hex"));
    expect(optionHash("Pizza")).toHaveLength(64);
    expect(optionHashBytes("Pizza")).toHaveLength(32);
  });

  it("encrypts a ballot the Baileys decryptor accepts", () => {
    const secret = new Uint8Array(createHash("sha256").update("round-trip").digest());
    const iv = new Uint8Array(POLL_VOTE_IV_BYTES).fill(7);
    const ballot = encryptPollBallot({
      optionTexts: ["Pizza", "Sushi"],
      pollMessageId: POLL_ID,
      pollCreatorJid: CREATOR,
      voterJid: ME,
      messageSecret: secret,
      iv,
    });
    expect(ballot.encIv).toEqual(iv);
    expect(ballot.encPayload.length).toBeGreaterThan(16);

    const decrypted = decryptPollVote(ballot, {
      pollEncKey: secret,
      pollCreatorJid: CREATOR,
      pollMsgId: POLL_ID,
      voterJid: ME,
    });
    expect(decrypted.selectedOptions).toHaveLength(2);
    expect(Buffer.from(decrypted.selectedOptions[0]!)).toHaveLength(32);
    expect(Buffer.from(decrypted.selectedOptions[0]!).toString("hex")).toBe(
      optionHash("Pizza"),
    );
    expect(Buffer.from(decrypted.selectedOptions[1]!).toString("hex")).toBe(
      optionHash("Sushi"),
    );
  });

  it("counts a real WhatsApp vote whose hashes are full SHA-256 digests", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const voter = "15550002222@s.whatsapp.net";
    const fullHash = createHash("sha256").update("Sushi").digest().toString("hex");
    expect(fullHash).toHaveLength(64);

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [
        {
          key: {
            remoteJid: GROUP,
            fromMe: false,
            id: "wa-full-hash-vote",
            participant: voter,
          },
          message: {
            pollUpdateMessage: {
              pollCreationMessageKey: {
                remoteJid: GROUP,
                fromMe: false,
                id: POLL_ID,
                participant: CREATOR,
              },
              vote: encryptPollBallot({
                optionTexts: ["Sushi"],
                pollMessageId: POLL_ID,
                pollCreatorJid: CREATOR,
                voterJid: voter,
                messageSecret: state.encKey!,
              }),
            },
          },
          messageTimestamp: 1_700_000_300,
        },
      ],
    });

    expect(state.ballots.get(voter)).toEqual(["opt-2"]);
    expect(state.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
    // The decryptor's selectedOptions really are 32 bytes, not a 16-byte slice.
    const emitted = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(emitted?.data.poll.totals[1]?.count).toBe(1);
  });
});

describe("native poll voting", () => {
  it("relays an encrypted pollUpdateMessage and records one ballot", async () => {
    const { session, events } = makeSession();
    const { state, sock } = seedPoll(session);

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });

    expect(sock.calls).toHaveLength(1);
    const call = sock.calls[0]!;
    expect(call.jid).toBe(GROUP);
    expect(call.options).toEqual({});

    const update = call.message.pollUpdateMessage;
    expect(update).toBeDefined();
    expect(update?.pollCreationMessageKey).toEqual(state.key);
    expect(update?.vote?.encIv).toBeInstanceOf(Uint8Array);
    expect(update?.vote?.encIv).toHaveLength(POLL_VOTE_IV_BYTES);
    expect(update?.vote?.encPayload).toBeInstanceOf(Uint8Array);
    expect(call.message.messageContextInfo?.messageSecret).toEqual(state.encKey);

    const decrypted = decryptPollVote(update!.vote!, {
      pollEncKey: state.encKey!,
      pollCreatorJid: CREATOR,
      pollMsgId: POLL_ID,
      voterJid: ME,
    });
    expect(decrypted.selectedOptions).toHaveLength(1);
    expect(Buffer.from(decrypted.selectedOptions[0]!).toString("hex")).toBe(
      optionHash("Sushi"),
    );

    // One ballot per voter, mirrored into the published totals.
    expect(state.ballots.size).toBe(1);
    expect(state.ballots.get(ME)).toEqual(["opt-2"]);
    expect(state.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);

    const updates = events.filter(
      (
        event,
      ): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]!.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("replaces the account's previous ballot instead of adding a second vote", async () => {
    const { session } = makeSession();
    const { state, sock } = seedPoll(session);

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-1"],
    });
    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });

    expect(sock.calls).toHaveLength(2);
    expect(state.ballots.size).toBe(1);
    expect(state.ballots.get(ME)).toEqual(["opt-2"]);
    expect(state.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("reports an evicted poll instead of sending a ballot it cannot seal", async () => {
    const { session } = makeSession();
    const sock = fakeSocket();
    (session as unknown as SessionInternals).sock = sock;

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: "unknown-poll",
        option_ids: ["opt-1"],
      }),
    ).rejects.toMatchObject({
      name: "PollTooOldError",
      code: "poll_too_old",
      statusCode: 410,
      message: "This poll is too old to vote from here.",
    });
    expect(sock.calls).toHaveLength(0);
  });

  it("refuses a poll whose message secret WhatsApp never shared", async () => {
    const { session } = makeSession();
    seedPoll(session, { encKey: null });

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1"],
      }),
    ).rejects.toMatchObject({
      name: "PollSecretUnavailableError",
      code: "poll_secret_unavailable",
      statusCode: 409,
    });
  });

  it("maps server option ids onto a recovered poll by option text", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals & {
      messageCache: Map<string, WAMessage>;
    };
    const sock = fakeSocket();
    internals.sock = sock;
    const secret = new Uint8Array(
      createHash("sha256").update("text-fallback").digest(),
    );
    internals.messageCache.set(POLL_ID, historyPoll(secret));

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["11111111-1111-4111-8111-111111111111"],
      option_texts: ["Sushi"],
    });

    expect(sock.calls).toHaveLength(1);
    expect(internals.polls.get(POLL_ID)?.ballots.get(ME)).toEqual(["opt-2"]);
    expect(
      decryptPollVote(sock.calls[0]!.message.pollUpdateMessage!.vote!, {
        pollEncKey: secret,
        pollCreatorJid: CREATOR,
        pollMsgId: POLL_ID,
        voterJid: ME,
      }).selectedOptions.map((hash) => Buffer.from(hash).toString("hex")),
    ).toEqual([optionHash("Sushi")]);
  });

  it("rejects unknown options and multi-select on a single-choice poll", async () => {
    const { session } = makeSession();
    seedPoll(session);

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-9"],
      }),
    ).rejects.toMatchObject({ code: "bad_request" });

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1", "opt-2"],
      }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });

  it("keeps saying the tally is a lower bound after an own vote", async () => {
    const { session, events } = makeSession();
    seedPoll(session, { partial: true });

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.counts_partial).toBe(true);
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("applies a ballot that arrives over the socket", async () => {
    // Baileys decrypts a live vote and emits it as `messages.update` against
    // the poll message; this is the path every incoming WhatsApp vote takes.
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const voter = "15550002222@s.whatsapp.net";
    const internals = session as unknown as {
      handleMessagesUpdate(updates: unknown[]): Promise<void>;
    };

    await internals.handleMessagesUpdate([
      {
        key: { ...state.key },
        update: {
          pollUpdates: [
            {
              pollUpdateMessageKey: {
                remoteJid: GROUP,
                fromMe: false,
                id: "wa-vote-1",
                participant: voter,
              },
              vote: { selectedOptions: [optionHashBytes("Sushi")] },
              senderTimestampMs: 1_700_000_100_000,
            },
          ],
        },
      },
    ]);

    expect(state.ballots.get(voter)).toEqual(["opt-2"]);
    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.message_remote_id).toBe(POLL_ID);
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("names a live voter from the ballot push name", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const voter = "15550004444@s.whatsapp.net";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], state.encKey!, null, "Ada")],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, name: "Ada", options: ["opt-2"] },
    ]);
    // The name is kept in the state so a later publish (another voter, or a
    // restart) still labels this ballot.
    expect(state.voterNames?.get(voter)).toBe("Ada");
  });

  it("falls back to the contact map for a voter name", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const voter = "15550005555@s.whatsapp.net";
    internals.contactNames.set(voter, "Grace");

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null)],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, name: "Grace", options: ["opt-1"] },
    ]);
  });

  it("prefers a saved contact name over the ballot push name", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const voter = "15550005555@s.whatsapp.net";
    internals.contactNames.set(voter, "Grace");

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null, "Ada")],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, name: "Grace", options: ["opt-1"] },
    ]);
  });

  it("names our own LID ballot from the profile, not a direct chat title", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    sock.user = {
      id: "15551234567:12@s.whatsapp.net",
      lid: "900123@lid",
      name: "My Profile",
    };
    internals.sock = sock;
    state.chatId = "15550001111@s.whatsapp.net";
    internals.chatTitles.set(state.chatId, "Peer Name");
    const voter = "900123@lid";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null, "Stale Push")],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, name: "My Profile", options: ["opt-1"] },
    ]);
  });

  it("never labels our own ballot with a direct chat title", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    sock.user = { id: "15551234567:12@s.whatsapp.net", lid: "900123@lid" };
    internals.sock = sock;
    state.chatId = "15550001111@s.whatsapp.net";
    internals.chatTitles.set(state.chatId, "Peer Name");
    const voter = "900123@lid";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null)],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, options: ["opt-1"] },
    ]);
  });

  it("prefers a direct chat title over a stored push name for a peer", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    state.chatId = "15550001111@s.whatsapp.net";
    internals.chatTitles.set(state.chatId, "Peer Name");
    const voter = "15550001111@s.whatsapp.net";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null, "Self Push")],
    });

    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.voters).toEqual([
      { id: voter, name: "Peer Name", options: ["opt-1"] },
    ]);
  });

  it("sanitizes voter names and drops control-only labels", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    const internals = session as unknown as SessionInternals;
    const longName = "X".repeat(150);
    const clean = "15550005551@s.whatsapp.net";
    const long = "15550005552@s.whatsapp.net";
    const empty = "15550005553@s.whatsapp.net";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [
        liveVote(clean, ["Pizza"], state.encKey!, null, " \u0000Ada\u0007\n "),
        liveVote(long, ["Pizza"], state.encKey!, null, longName),
        liveVote(empty, ["Pizza"], state.encKey!, null, " \n\u0000 "),
      ],
    });

    const update = events
      .filter(
        (event): event is EventEnvelope<"poll_update"> =>
          event.type === "poll_update",
      )
      .at(-1);
    const voters = update?.data.poll.voters ?? [];
    expect(voters).toContainEqual({
      id: clean,
      name: "Ada",
      options: ["opt-1"],
    });
    expect(voters).toContainEqual({
      id: long,
      name: "X".repeat(100),
      options: ["opt-1"],
    });
    const emptyVoter = voters.find((voter) => voter.id === empty);
    expect(emptyVoter?.options).toEqual(["opt-1"]);
    expect(emptyVoter?.name).toBeUndefined();
    expect(state.voterNames?.get(clean)).toBe("Ada");
    expect(state.voterNames?.get(long)).toBe("X".repeat(100));
    expect(state.voterNames?.has(empty)).toBe(false);
  });

  it("counts ballots that are still sealed inside a history batch", async () => {
    // History arrives as raw messages: the vote is still an encrypted
    // `pollUpdateMessage`, and nothing else will ever deliver it again.
    const secret = new Uint8Array(createHash("sha256").update("history").digest());
    const voter = "15550003333@s.whatsapp.net";
    const ballots = decryptHistoryVotes(
      [historyPoll(secret), historyVote(secret, voter)],
      ME,
    );
    expect(ballots.undecrypted).toBe(0);
    expect(ballots.ballots.get(POLL_ID)?.get(voter)).toEqual([
      optionHash("Sushi"),
    ]);

    // The whole import path: the poll message event must carry the recovered
    // count, not a confident zero.
    const { session, events } = makeSession();
    (session as unknown as SessionInternals).sock = fakeSocket();
    await (session as unknown as SessionInternals).handleHistory({
      chats: [],
      contacts: [],
      messages: [historyPoll(secret), historyVote(secret, voter)],
    });

    const historyEvent = events.find(
      (event): event is EventEnvelope<"history"> => event.type === "history",
    );
    const pollMessage = historyEvent?.data.messages.find(
      (entry) => entry.message.remote_id === POLL_ID,
    );
    expect(pollMessage?.message.poll?.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
    expect(pollMessage?.message.poll?.counts_partial).toBe(true);
    expect(pollMessage?.message.poll?.anonymous).toBe(true);
  });

  it("recovers the secret and votes from a V4-wrapped history poll", () => {
    // WhatsApp wraps the inner poll in pollCreationMessageV4 and puts the
    // message secret on the outer envelope. Both must survive history import.
    const secret = new Uint8Array(createHash("sha256").update("v4-outer").digest());
    const voter = "15550004444@s.whatsapp.net";
    const creatorPn = "15550001111@s.whatsapp.net";
    const creatorLid = "900111@lid";
    const wrapped: WAMessage = {
      key: {
        remoteJid: GROUP,
        fromMe: false,
        id: POLL_ID,
        participant: creatorLid,
        participantAlt: creatorPn,
      },
      message: {
        pollCreationMessageV4: {
          message: {
            pollCreationMessage: {
              name: "Lunch?",
              options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
              selectableOptionsCount: 1,
            },
          },
        },
        messageContextInfo: { messageSecret: secret },
      },
      messageTimestamp: 1_700_000_000,
    };
    const ballot = encryptPollBallot({
      optionTexts: ["Sushi"],
      pollMessageId: POLL_ID,
      pollCreatorJid: creatorPn,
      voterJid: voter,
      messageSecret: secret,
    });
    const vote: WAMessage = {
      key: {
        remoteJid: GROUP,
        fromMe: false,
        id: "wa-vote-v4",
        participant: voter,
      },
      message: {
        pollUpdateMessage: {
          pollCreationMessageKey: {
            remoteJid: GROUP,
            fromMe: false,
            id: POLL_ID,
            participant: creatorLid,
          },
          vote: { encPayload: ballot.encPayload, encIv: ballot.encIv },
        },
      },
      messageTimestamp: 1_700_000_100,
    };

    const recovered = decryptHistoryVotes([wrapped, vote], ME);
    expect(recovered.undecrypted).toBe(0);
    expect(recovered.ballots.get(POLL_ID)?.get(voter)).toEqual([
      optionHash("Sushi"),
    ]);
  });

  it("takes the vote back when the empty ballot is relayed", async () => {
    const { session, events } = makeSession();
    const { state, sock } = seedPoll(session);

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });
    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: [],
    });

    expect(sock.calls).toHaveLength(2);
    // WhatsApp takes a vote back with a ballot that selects nothing.
    const removed = decryptPollVote(sock.calls[1]!.message.pollUpdateMessage!.vote!, {
      pollEncKey: state.encKey!,
      pollCreatorJid: CREATOR,
      pollMsgId: POLL_ID,
      voterJid: ME,
    });
    expect(removed.selectedOptions).toHaveLength(0);
    expect(state.ballots.has(ME)).toBe(false);
    const updates = events.filter(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(updates.at(-1)?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 0 },
    ]);
  });

  it("moves the vote by relaying the new full selection", async () => {
    const { session } = makeSession();
    const { state, sock } = seedPoll(session);

    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-1"],
    });
    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });

    const moved = decryptPollVote(sock.calls[1]!.message.pollUpdateMessage!.vote!, {
      pollEncKey: state.encKey!,
      pollCreatorJid: CREATOR,
      pollMsgId: POLL_ID,
      voterJid: ME,
    });
    expect(
      moved.selectedOptions.map((hash) => Buffer.from(hash).toString("hex")),
    ).toEqual([optionHash("Sushi")]);
  });

  it("keeps who voted for what on a poll that shows voters", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    state.poll = { ...state.poll, anonymous: false };
    const secret = state.encKey!;
    const first = "15550007777@s.whatsapp.net";
    const second = "15550008888@s.whatsapp.net";

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [
        liveVote(first, ["Pizza"], secret, null),
        liveVote(second, ["Sushi"], secret, null),
      ],
    });

    const update = events
      .filter(
        (event): event is EventEnvelope<"poll_update"> =>
          event.type === "poll_update",
      )
      .at(-1);
    expect(update?.data.poll.voters).toEqual([
      { id: first, options: ["opt-1"] },
      { id: second, options: ["opt-2"] },
    ]);
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 1 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("counts a ballot on a poll that hides voter names", async () => {
    const { session, events } = makeSession();
    const { state } = seedPoll(session);
    state.poll = { ...state.poll, anonymous: true };
    const voter = "15550009999@s.whatsapp.net";

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Pizza"], state.encKey!, null)],
    });

    const update = events
      .filter(
        (event): event is EventEnvelope<"poll_update"> =>
          event.type === "poll_update",
      )
      .at(-1);
    // The anonymous flag travels with the poll; the ballot itself is still
    // counted and listed (the UI decides whether to show it).
    expect(update?.data.poll.anonymous).toBe(true);
    expect(update?.data.poll.voters).toEqual([{ id: voter, options: ["opt-1"] }]);
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 1 },
      { option_id: "opt-2", count: 0 },
    ]);
  });

  it("recovers a poll's message secret from an incoming ballot", async () => {
    // A poll imported from history can arrive without its secret. WA Web
    // repeats the secret on the ballot envelope, so the vote is still readable
    // and every ballot after it is too.
    const { session } = makeSession();
    const { state } = seedPoll(session, { encKey: null });
    const secret = new Uint8Array(createHash("sha256").update("recovered").digest());
    const voter = "15550004444@s.whatsapp.net";

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], secret, secret)],
    });

    expect(state.encKey).toEqual(secret);
    expect(state.ballots.get(voter)).toEqual(["opt-2"]);
    expect(state.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("degrades to an unknown tally when no secret ever arrives", async () => {
    // Nothing can open this ballot, so the bridge must not publish zeros as if
    // it had counted the poll: the tally stays a lower bound.
    const { session, events } = makeSession();
    const { state } = seedPoll(session, { encKey: null, partial: true });
    const voter = "15550005555@s.whatsapp.net";

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], new Uint8Array(32), null)],
    });

    expect(state.ballots.size).toBe(0);
    expect(state.poll.counts_partial).toBe(true);
    expect(state.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 0 },
    ]);
    expect(
      events.some((event) => event.type === "poll_update"),
    ).toBe(false);
  });

  it("decrypts a ballot sealed with mixed LID/PN forms", async () => {
    // WA seals the addon against the creator and voter identities, and either
    // side can be stored as a LID while the bridge knows the PN (or back).
    const { session } = makeSession();
    const { state } = seedPoll(session);
    const creatorLid = "900001@lid";
    const voterPn = "15550006666@s.whatsapp.net";
    const voterLid = "900002@lid";
    state.key.participantAlt = creatorLid;
    const secret = new Uint8Array(createHash("sha256").update("lid-pair").digest());

    await (session as unknown as SessionInternals).handleMessagesUpsert({
      type: "notify",
      messages: [
        {
          key: {
            remoteJid: GROUP,
            fromMe: false,
            id: "wa-lid-vote",
            participant: voterPn,
            participantAlt: voterLid,
          },
          message: {
            pollUpdateMessage: {
              pollCreationMessageKey: {
                remoteJid: GROUP,
                fromMe: false,
                id: POLL_ID,
                participant: CREATOR,
              },
              vote: encryptPollBallot({
                optionTexts: ["Sushi"],
                pollMessageId: POLL_ID,
                pollCreatorJid: creatorLid,
                voterJid: voterLid,
                messageSecret: secret,
              }),
            },
            // The bridge's own secret is different, so this only opens with
            // the secret repeated on the ballot.
            messageContextInfo: { messageSecret: secret },
          },
          messageTimestamp: 1_700_000_300,
        },
      ],
    });

    // `getKeyAuthor` prefers the LID alternate, so that is the ballot owner.
    expect(state.ballots.get(voterLid)).toEqual(["opt-2"]);
    expect(state.encKey).toEqual(secret);
  });

  it("votes on a persisted poll after a restart", async () => {
    let stored: unknown = null;
    const persistentServer: ServerClient = {
      ...server,
      getCreds: async () => stored,
      saveCreds: async (_baseUrl, _userId, creds) => {
        stored = creds;
      },
    };
    const secret = new Uint8Array(createHash("sha256").update("restart").digest());

    const first = makeSession(persistentServer);
    const firstInternals = first.session as unknown as SessionInternals;
    await firstInternals.ensureAuthState();
    firstInternals.sock = fakeSocket();
    await firstInternals.handleHistory({
      chats: [],
      contacts: [],
      messages: [historyPoll(secret)],
    });
    await firstInternals.flushCreds();
    expect(stored).not.toBeNull();

    // A new session object with the same stored credentials is a restart:
    // the poll secret and key material must come back from the auth store.
    const second = makeSession(persistentServer);
    const secondInternals = second.session as unknown as SessionInternals;
    await secondInternals.ensureAuthState();
    expect(secondInternals.polls.has(POLL_ID)).toBe(true);

    const sock = fakeSocket();
    secondInternals.sock = sock;
    await second.session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: ["opt-2"],
    });
    expect(sock.calls).toHaveLength(1);
    expect(
      decryptPollVote(sock.calls[0]!.message.pollUpdateMessage!.vote!, {
        pollEncKey: secret,
        pollCreatorJid: CREATOR,
        pollMsgId: POLL_ID,
        voterJid: ME,
      }).selectedOptions,
    ).toHaveLength(1);
  });

  it("rehydrates poll state from the dedicated file after a restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-"));
    try {
      let stored: unknown = null;
      const persistentServer: ServerClient = {
        ...server,
        getCreds: async () => stored,
        saveCreds: async (_baseUrl, _userId, creds) => {
          stored = creds;
        },
      };
      const secret = new Uint8Array(
        createHash("sha256").update("file-restart").digest(),
      );

      const first = makeSession(persistentServer, {
        pollStateDir: dir,
        credentialSaveDebounceMs: 0,
      });
      const firstInternals = first.session as unknown as SessionInternals & {
        flushCreds(): Promise<void>;
        flushPollStateFile(): Promise<void>;
      };
      await firstInternals.ensureAuthState();
      const { state } = seedPoll(first.session);
      state.encKey = secret;
      firstInternals.persistPoll(state);
      await firstInternals.flushCreds();
      await firstInternals.flushPollStateFile();

      // Remove the opaque credentials bucket: only the per-user file remains.
      const credsRecord = stored as {
        keys?: Record<string, unknown>;
      };
      expect(credsRecord.keys?.["ppipac:poll-state"]).toBeDefined();
      delete credsRecord.keys?.["ppipac:poll-state"];

      const second = makeSession(persistentServer, { pollStateDir: dir });
      const secondInternals = second.session as unknown as SessionInternals;
      await secondInternals.ensureAuthState();
      expect(secondInternals.polls.has(POLL_ID)).toBe(true);
      expect(secondInternals.polls.get(POLL_ID)?.encKey).toEqual(secret);

      const sock = fakeSocket();
      secondInternals.sock = sock;
      await second.session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-2"],
      });
      expect(sock.calls).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("logout clears the persisted poll file and pending ballots", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-logout-"));
    try {
      const { session } = makeSession(server, {
        pollStateDir: dir,
        credentialSaveDebounceMs: 0,
      });
      const internals = session as unknown as SessionInternals;
      await internals.ensureAuthState();
      const { state } = seedPoll(session);
      internals.persistPoll(state);
      internals.pendingPollBallots.set(POLL_ID, [{ kind: "hashes" }]);
      await internals.flushPollStateFile();
      const path = join(dir, `polls-${USER_ID}.json`);
      expect(existsSync(path)).toBe(true);

      await session.logout();

      expect(existsSync(path)).toBe(false);
      expect(internals.polls.size).toBe(0);
      expect(internals.pendingPollBallots.size).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("wipeCreds clears poll secrets, ballots and the persisted state file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-wipe-"));
    try {
      const { session } = makeSession(server, {
        pollStateDir: dir,
        credentialSaveDebounceMs: 0,
      });
      const internals = session as unknown as SessionInternals;
      await internals.ensureAuthState();
      const { state } = seedPoll(session);
      internals.persistPoll(state);
      internals.pendingPollBallots.set(POLL_ID, [{ kind: "hashes" }]);
      await internals.flushPollStateFile();
      const path = join(dir, `polls-${USER_ID}.json`);
      expect(existsSync(path)).toBe(true);

      await internals.wipeCreds();

      expect(existsSync(path)).toBe(false);
      expect(internals.polls.size).toBe(0);
      expect(internals.pendingPollBallots.size).toBe(0);
      expect(internals.pollFileDirty).toBe(false);
      expect(internals.keyStore).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("persists the partial tally flag across a restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-partial-"));
    try {
      let stored: unknown = null;
      const persistentServer: ServerClient = {
        ...server,
        getCreds: async () => stored,
        saveCreds: async (_baseUrl, _userId, creds) => {
          stored = creds;
        },
      };
      const first = makeSession(persistentServer, {
        pollStateDir: dir,
        credentialSaveDebounceMs: 0,
      });
      const firstInternals = first.session as unknown as SessionInternals;
      await firstInternals.ensureAuthState();
      const { state } = seedPoll(first.session);
      firstInternals.persistPoll(state);
      await firstInternals.flushCreds();
      await firstInternals.flushPollStateFile();

      firstInternals.markPollTalliesPartial();
      expect(state.partial).toBe(true);
      expect(state.poll.counts_partial).toBe(true);
      await firstInternals.flushCreds();
      await firstInternals.flushPollStateFile();

      // Drop the opaque credentials bucket so only the sidecar file can
      // restore the state after the simulated restart.
      const credsRecord = stored as { keys?: Record<string, unknown> };
      expect(credsRecord.keys?.["ppipac:poll-state"]).toBeDefined();
      delete credsRecord.keys?.["ppipac:poll-state"];

      const second = makeSession(persistentServer, { pollStateDir: dir });
      const secondInternals = second.session as unknown as SessionInternals;
      await secondInternals.ensureAuthState();
      const restored = secondInternals.polls.get(POLL_ID);
      expect(restored?.partial).toBe(true);
      expect(restored?.poll.counts_partial).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("marks polls restored from KV and the sidecar as partial on load", async () => {
    for (const source of ["kv", "file"] as const) {
      const dir = await mkdtemp(join(tmpdir(), `ppipac-polls-restore-${source}-`));
      try {
        let stored: unknown = null;
        const persistentServer: ServerClient = {
          ...server,
          getCreds: async () => stored,
          saveCreds: async (_baseUrl, _userId, creds) => {
            stored = creds;
          },
        };
        const first = makeSession(persistentServer, {
          ...(source === "file"
            ? { pollStateDir: dir, credentialSaveDebounceMs: 0 }
            : { credentialSaveDebounceMs: 0 }),
        });
        const firstInternals = first.session as unknown as SessionInternals;
        await firstInternals.ensureAuthState();
        const { state } = seedPoll(first.session, { partial: false });
        expect(state.poll.counts_partial).toBeUndefined();
        firstInternals.persistPoll(state);
        await firstInternals.flushCreds();
        if (source === "file") {
          await firstInternals.flushPollStateFile();
          const credsRecord = stored as { keys?: Record<string, unknown> };
          expect(credsRecord.keys?.["ppipac:poll-state"]).toBeDefined();
          delete credsRecord.keys?.["ppipac:poll-state"];
        }

        const second = makeSession(
          persistentServer,
          source === "file" ? { pollStateDir: dir } : {},
        );
        const secondInternals = second.session as unknown as SessionInternals;
        await secondInternals.ensureAuthState();
        const restored = secondInternals.polls.get(POLL_ID);
        expect(restored?.partial).toBe(true);
        expect(restored?.poll.counts_partial).toBe(true);

        secondInternals.sock = fakeSocket();
        await second.session.vote({
          remote_id: GROUP,
          message_remote_id: POLL_ID,
          option_ids: ["opt-2"],
        });
        const update = second.events.find(
          (event): event is EventEnvelope<"poll_update"> =>
            event.type === "poll_update",
        );
        expect(update?.data.poll.counts_partial).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it("keeps poll state dirty and retries after a failed file save", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-retry-"));
    try {
      const { session } = makeSession(server, {
        pollStateDir: dir,
        credentialSaveDebounceMs: 0,
      });
      const internals = session as unknown as SessionInternals;
      await internals.ensureAuthState();
      const { state } = seedPoll(session);
      const path = join(dir, `polls-${USER_ID}.json`);
      // A directory at the destination makes the atomic rename fail.
      await mkdir(path);
      internals.persistPoll(state);
      await internals.flushPollStateFile();
      expect(internals.pollFileDirty).toBe(true);
      expect(internals.pollFileTimer).not.toBeNull();

      await rm(path, { recursive: true, force: true });
      await internals.flushPollStateFile();
      expect(internals.pollFileDirty).toBe(false);
      expect(existsSync(path)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("starts with an unwritable poll state dir, logs clearly and still votes in memory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ppipac-polls-unwritable-"));
    try {
      const blocker = join(dir, "not-a-dir");
      await writeFile(blocker, "x");
      const warnings: string[] = [];
      const capturing: LoggerLike = {
        debug: () => {},
        info: () => {},
        warn: (_context, message) => {
          warnings.push(message ?? "");
        },
        error: () => {},
        child: () => capturing,
      };
      const { session } = makeSession(
        server,
        {
          pollStateDir: join(blocker, "polls"),
          credentialSaveDebounceMs: 0,
        },
        capturing,
      );
      const internals = session as unknown as SessionInternals;
      await internals.ensureAuthState();
      expect(
        warnings.some(
          (message) =>
            message.includes("not writable") &&
            message.includes("stays in memory only"),
        ),
      ).toBe(true);

      const { state, sock } = seedPoll(session);
      internals.persistPoll(state);
      await internals.flushPollStateFile();
      expect(internals.pollFileDirty).toBe(true);
      expect(internals.pollFileTimer).not.toBeNull();

      await session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-2"],
      });
      expect(sock.calls).toHaveLength(1);
      expect(internals.polls.has(POLL_ID)).toBe(true);
      if (internals.pollFileTimer !== null) {
        clearTimeout(internals.pollFileTimer);
        internals.pollFileTimer = null;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("anchors history recovery for an unknown poll vote at the poll timestamp", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    internals.sock = sock;
    const timestamp = 1_700_000_000_000;

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1"],
        poll_timestamp_ms: timestamp,
      }),
    ).rejects.toMatchObject({ code: "poll_too_old" });

    expect(sock.resendRequests).toHaveLength(1);
    expect(sock.resendRequests[0]).toMatchObject({
      id: POLL_ID,
      remoteJid: GROUP,
    });
    expect(sock.historyRequests).toHaveLength(1);
    expect(sock.historyRequests[0]?.timestampMs).toBe(timestamp);
    expect(sock.historyRequests[0]?.key).toMatchObject({
      id: POLL_ID,
      remoteJid: GROUP,
    });
  });

  it("falls back to a cached message anchor then now for unknown poll history", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals & {
      messageCache: Map<string, WAMessage>;
    };
    const sock = fakeSocket();
    internals.sock = sock;
    const cachedKey: WAMessageKey = {
      remoteJid: GROUP,
      fromMe: false,
      id: POLL_ID,
      participant: CREATOR,
    };
    internals.messageCache.set(POLL_ID, {
      key: cachedKey,
      message: { conversation: "not a poll" },
      messageTimestamp: 1_700_000_000,
    });

    await expect(
      session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1"],
      }),
    ).rejects.toMatchObject({ code: "poll_too_old" });

    expect(sock.historyRequests).toHaveLength(1);
    expect(sock.historyRequests[0]?.key).toEqual(cachedKey);
    expect(sock.historyRequests[0]?.timestampMs).toBe(1_700_000_000_000);

    const fallback = makeSession();
    const fallbackInternals = fallback.session as unknown as SessionInternals;
    const fallbackSock = fakeSocket();
    fallbackInternals.sock = fallbackSock;
    const before = Date.now();
    await expect(
      fallback.session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1"],
      }),
    ).rejects.toMatchObject({ code: "poll_too_old" });
    const after = Date.now();
    expect(fallbackSock.historyRequests).toHaveLength(1);
    expect(fallbackSock.historyRequests[0]?.timestampMs).toBeGreaterThanOrEqual(
      before,
    );
    expect(fallbackSock.historyRequests[0]?.timestampMs).toBeLessThanOrEqual(
      after,
    );
  });

  it("includes remoteJidAlt in the history key for an alternate-addressed chat", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    internals.sock = sock;
    const secret = new Uint8Array(
      createHash("sha256").update("alt-jid").digest(),
    );
    const voter = "15550002222@s.whatsapp.net";
    const primary = "120363000000000001@lid";
    const alternate = "15550001111@s.whatsapp.net";
    const ballot = encryptPollBallot({
      optionTexts: ["Sushi"],
      pollMessageId: POLL_ID,
      pollCreatorJid: CREATOR,
      voterJid: voter,
      messageSecret: secret,
    });

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [
        {
          key: {
            remoteJid: primary,
            remoteJidAlt: alternate,
            fromMe: false,
            id: "wa-alt-vote",
            participant: voter,
          },
          message: {
            pollUpdateMessage: {
              pollCreationMessageKey: {
                remoteJid: primary,
                remoteJidAlt: alternate,
                fromMe: false,
                id: POLL_ID,
                participant: CREATOR,
              },
              vote: { encPayload: ballot.encPayload, encIv: ballot.encIv },
            },
          },
          messageTimestamp: 1_700_000_200,
        },
      ],
    });

    expect(sock.resendRequests).toHaveLength(1);
    expect(sock.resendRequests[0]).toMatchObject({
      id: POLL_ID,
      remoteJid: primary,
      remoteJidAlt: alternate,
    });
  });

  it("recovers a missing poll secret from the message cache or auth store", async () => {
    for (const source of ["cache", "store"] as const) {
      const { session } = makeSession();
      const internals = session as unknown as SessionInternals & {
        messageCache: Map<string, WAMessage>;
        keyStore: { writeState(name: string, value: unknown): void } | null;
      };
      await internals.ensureAuthState();
      const { state, sock } = seedPoll(session, { encKey: null });
      const secret = new Uint8Array(
        createHash("sha256").update(`source-${source}`).digest(),
      );
      if (source === "cache") {
        internals.messageCache.set(POLL_ID, historyPoll(secret));
      } else {
        internals.keyStore?.writeState("message-secret", {
          [`${GROUP}_${CREATOR}_${POLL_ID}`]: { secret },
        });
      }

      await session.vote({
        remote_id: GROUP,
        message_remote_id: POLL_ID,
        option_ids: ["opt-1"],
      });
      expect(sock.calls).toHaveLength(1);
      expect(state.encKey).toEqual(secret);
    }
  });

  it("recovers a poll from the message cache when its ballot arrives", async () => {
    const { session, events } = makeSession();
    const internals = session as unknown as SessionInternals & {
      messageCache: Map<string, WAMessage>;
    };
    const sock = fakeSocket();
    internals.sock = sock;
    const secret = new Uint8Array(
      createHash("sha256").update("cached-poll").digest(),
    );
    internals.messageCache.set(POLL_ID, historyPoll(secret));
    const voter = "15550002222@s.whatsapp.net";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], secret, null)],
    });

    const recovered = internals.polls.get(POLL_ID);
    expect(recovered?.encKey).toEqual(secret);
    expect(recovered?.ballots.get(voter)).toEqual(["opt-2"]);
    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("requests history for an unknown poll and replays the pending ballot", async () => {
    const { session, events } = makeSession();
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    internals.sock = sock;
    const secret = new Uint8Array(
      createHash("sha256").update("on-demand").digest(),
    );
    const voter = "15550003333@s.whatsapp.net";

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], secret, secret)],
    });

    expect(sock.resendRequests).toHaveLength(1);
    expect(sock.resendRequests[0]).toMatchObject({
      id: POLL_ID,
      remoteJid: GROUP,
    });
    expect(sock.historyRequests).toHaveLength(1);
    expect(sock.historyRequests[0]?.key).toMatchObject({
      id: `wa-live-${voter}`,
      remoteJid: GROUP,
    });
    expect(sock.historyRequests[0]?.count).toBeGreaterThanOrEqual(50);
    expect(internals.polls.has(POLL_ID)).toBe(false);

    await internals.handleHistory({
      chats: [],
      contacts: [],
      messages: [historyPoll(secret)],
    });
    await waitFor(
      () =>
        events.some((event) => event.type === "poll_update") &&
        internals.polls.get(POLL_ID)?.ballots.get(voter) !== undefined,
    );

    expect(internals.polls.get(POLL_ID)?.ballots.get(voter)).toEqual(["opt-2"]);
    const update = events.find(
      (event): event is EventEnvelope<"poll_update"> =>
        event.type === "poll_update",
    );
    expect(update?.data.poll.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("keeps a pending ballot when the recovered poll still lacks its secret", async () => {
    const { session, events } = makeSession();
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    internals.sock = sock;
    const secret = new Uint8Array(
      createHash("sha256").update("pending-retry").digest(),
    );
    const voter = "15550004444@s.whatsapp.net";

    // The ballot repeats no secret, so it only opens with the poll's secret.
    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [liveVote(voter, ["Sushi"], secret, null)],
    });
    await internals.handleHistory({
      chats: [],
      contacts: [],
      messages: [pollWithoutSecret()],
    });
    await waitFor(() =>
      events.some((event) => event.type === "history"),
    );
    expect(events.some((event) => event.type === "poll_update")).toBe(false);
    expect(internals.polls.get(POLL_ID)?.ballots.size).toBe(0);

    // A later history copy with the secret arrives and the sealed ballot is
    // replayed instead of being discarded.
    await internals.handleHistory({
      chats: [],
      contacts: [],
      messages: [historyPoll(secret)],
    });
    await waitFor(() =>
      internals.polls.get(POLL_ID)?.ballots.get(voter) !== undefined,
    );
    expect(internals.polls.get(POLL_ID)?.ballots.get(voter)).toEqual(["opt-2"]);
  });

  it("always marks an incoming live poll as a partial tally", async () => {
    const { session, events } = makeSession();
    const internals = session as unknown as SessionInternals;
    internals.sock = fakeSocket();
    const secret = new Uint8Array(
      createHash("sha256").update("live-partial").digest(),
    );

    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [historyPoll(secret)],
    });

    const pollEvent = events.find(
      (
        event,
      ): event is EventEnvelope<"message"> & {
        data: { message: { poll?: BridgePoll } };
      } => event.type === "message",
    );
    // WhatsApp never hands a device a tally it did not count itself; only a
    // poll this account sent can start complete.
    expect(pollEvent?.data.message.poll?.counts_partial).toBe(true);
  });

  it("keeps a poll sent by this account as a complete tally", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals;
    const sock = fakeSocket();
    const sent: WAMessage = {
      key: { remoteJid: GROUP, id: "wa-own-poll-1", fromMe: true },
      message: {
        pollCreationMessage: {
          name: "Lunch?",
          options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
          selectableOptionsCount: 1,
        },
        messageContextInfo: { messageSecret: new Uint8Array(32).fill(5) },
      },
      messageTimestamp: 1_700_000_000,
    };
    sock.sendMessage = async () => sent;
    internals.sock = sock;

    await session.send({
      remote_id: GROUP,
      text: null,
      reply_to_remote_id: null,
      view_once: false,
      media: null,
      poll: {
        id: "local-own-poll",
        question: "Lunch?",
        options: ["Pizza", "Sushi"],
      },
    });

    const state = internals.polls.get("wa-own-poll-1");
    expect(state?.partial).toBe(false);
    expect(state?.poll.counts_partial).toBeUndefined();
  });

  it("evicts the oldest persisted polls to stay under the byte cap", async () => {
    const { session } = makeSession();
    const internals = session as unknown as SessionInternals;
    await internals.ensureAuthState();

    // A poll with hundreds of voters serializes large; the count cap alone
    // would let the bucket grow past the credentials budget.
    const ballots = new Map<string, string[]>();
    for (let i = 0; i < 400; i += 1) {
      ballots.set(`1555000${i}@s.whatsapp.net`, ["opt-1", "opt-2"]);
    }
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const messageId = `wa-poll-${i}`;
      ids.push(messageId);
      internals.persistPoll({
        poll: fixturePoll(),
        messageId,
        chatId: GROUP,
        creatorJid: CREATOR,
        key: {
          remoteJid: GROUP,
          fromMe: false,
          id: messageId,
          participant: CREATOR,
        },
        encKey: new Uint8Array(32),
        partial: false,
        createdAtMs: 1_700_000_000_000 + i,
        ballots,
      });
    }

    const bucket = internals.keyStore?.readState("ppipac:poll-state") as
      | { polls: Record<string, unknown> }
      | undefined;
    expect(bucket).toBeDefined();
    const polls = bucket!.polls;
    expect(
      Buffer.byteLength(JSON.stringify({ polls }), "utf8"),
    ).toBeLessThanOrEqual(POLL_PERSIST_MAX_BYTES);
    const kept = Object.keys(polls);
    expect(kept).toContain(ids[ids.length - 1]);
    expect(kept).not.toContain(ids[0]);
    expect(kept.length).toBeLessThan(ids.length);
  });

  it("marks a history poll without a secret as unknown, never a complete zero", async () => {
    const { session, events } = makeSession();
    (session as unknown as SessionInternals).sock = fakeSocket();
    await (session as unknown as SessionInternals).handleHistory({
      chats: [],
      contacts: [],
      messages: [pollWithoutSecret()],
    });

    const historyEvent = events.find(
      (event): event is EventEnvelope<"history"> => event.type === "history",
    );
    const poll = historyEvent?.data.messages.find(
      (entry) => entry.message.remote_id === POLL_ID,
    )?.message.poll;
    expect(poll?.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 0 },
    ]);
    // The zeros are only honest together with this flag; without it the card
    // would print "0 votes" about a poll the group has already answered.
    expect(poll?.counts_partial).toBe(true);
  });
});

function historyPoll(messageSecret: Uint8Array): WAMessage {
  return {
    key: {
      remoteJid: GROUP,
      fromMe: false,
      id: POLL_ID,
      participant: CREATOR,
    },
    message: {
      pollCreationMessage: {
        name: "Lunch?",
        options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
        selectableOptionsCount: 1,
        hideParticipantName: true,
      },
      messageContextInfo: { messageSecret },
    },
    messageTimestamp: 1_700_000_000,
  };
}

function historyVote(messageSecret: Uint8Array, voterJid: string): WAMessage {
  const ballot = encryptPollBallot({
    optionTexts: ["Sushi"],
    pollMessageId: POLL_ID,
    pollCreatorJid: CREATOR,
    voterJid,
    messageSecret,
  });
  return {
    key: {
      remoteJid: GROUP,
      fromMe: false,
      id: "wa-vote-history-1",
      participant: voterJid,
    },
    message: {
      pollUpdateMessage: {
        pollCreationMessageKey: {
          remoteJid: GROUP,
          fromMe: false,
          id: POLL_ID,
          participant: CREATOR,
        },
        vote: { encPayload: ballot.encPayload, encIv: ballot.encIv },
      },
    },
    messageTimestamp: 1_700_000_100,
  };
}

/** A poll creation message WhatsApp sent without its message secret. */
function pollWithoutSecret(): WAMessage {
  return {
    key: {
      remoteJid: GROUP,
      fromMe: false,
      id: POLL_ID,
      participant: CREATOR,
    },
    message: {
      pollCreationMessage: {
        name: "Lunch?",
        options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
        selectableOptionsCount: 1,
      },
    },
    messageTimestamp: 1_700_000_000,
  };
}

/**
 * A ballot as it arrives live in `messages.upsert`: still sealed, with the poll
 * secret optionally repeated in the envelope's context.
 */
function liveVote(
  voterJid: string,
  optionTexts: string[],
  secret: Uint8Array,
  envelopeSecret: Uint8Array | null,
  pushName?: string,
): WAMessage {
  const ballot = encryptPollBallot({
    optionTexts,
    pollMessageId: POLL_ID,
    pollCreatorJid: CREATOR,
    voterJid,
    messageSecret: secret,
  });
  return {
    key: {
      remoteJid: GROUP,
      fromMe: false,
      id: `wa-live-${voterJid}`,
      participant: voterJid,
    },
    ...(pushName === undefined ? {} : { pushName }),
    message: {
      pollUpdateMessage: {
        pollCreationMessageKey: {
          remoteJid: GROUP,
          fromMe: false,
          id: POLL_ID,
          participant: CREATOR,
        },
        vote: { encPayload: ballot.encPayload, encIv: ballot.encIv },
      },
      ...(envelopeSecret === null
        ? {}
        : { messageContextInfo: { messageSecret: envelopeSecret } }),
    },
    messageTimestamp: 1_700_000_200,
  };
}

describe("LID groups", () => {
  const CREATOR_LID = "900000000000001@lid";
  const VOTER_LID = "900000000000002@lid";
  const VOTER_PN = "15550002222@s.whatsapp.net";
  const ME_LID = "900000000000003@lid";
  const PAIRS = [
    { lid: CREATOR_LID, pn: CREATOR },
    { lid: VOTER_LID, pn: VOTER_PN },
  ];
  const lidMapping = {
    getPNsForLIDs: async (lids: string[]) =>
      PAIRS.filter((pair) => lids.includes(pair.lid)),
    getLIDsForPNs: async (pns: string[]) =>
      PAIRS.filter((pair) => pns.includes(pair.pn)),
    getPNForLID: async (lid: string) =>
      PAIRS.find((pair) => pair.lid === lid)?.pn ?? null,
    storeLIDPNMappings: async () => {},
  };

  function setup() {
    const made = makeSession();
    const seeded = seedPoll(made.session);
    Object.assign(seeded.sock, { signalRepository: { lidMapping } });
    return { ...made, ...seeded, internals: made.session as unknown as SessionInternals };
  }

  function ballot(secret: Uint8Array, creator: string, voter: string, keyVoter: string) {
    return {
      key: { remoteJid: GROUP, fromMe: false, id: "lid-vote", participant: keyVoter },
      messageTimestamp: 1_700_000_100,
      message: {
        pollUpdateMessage: {
          pollCreationMessageKey: { remoteJid: GROUP, fromMe: false, id: POLL_ID },
          vote: encryptPollBallot({
            optionTexts: ["Sushi"],
            pollMessageId: POLL_ID,
            pollCreatorJid: creator,
            voterJid: voter,
            messageSecret: secret,
          }),
          senderTimestampMs: 1_700_000_100_000,
        },
      },
    } as unknown as WAMessage;
  }

  it("opens a live ballot sealed with LIDs when the keys only carry numbers", async () => {
    const { internals, state } = setup();
    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [ballot(state.encKey!, CREATOR_LID, VOTER_LID, VOTER_PN)],
    });
    expect(internals.polls.get(POLL_ID)?.ballots.size).toBe(1);
    expect(internals.pendingPollBallots.size).toBe(0);
  });

  it("opens a live ballot sealed with numbers when the keys only carry LIDs", async () => {
    const { internals, state } = setup();
    state.creatorJid = CREATOR_LID;
    state.key.participant = CREATOR_LID;
    await internals.handleMessagesUpsert({
      type: "notify",
      messages: [ballot(state.encKey!, CREATOR, VOTER_PN, VOTER_LID)],
    });
    expect(internals.polls.get(POLL_ID)?.ballots.size).toBe(1);
  });

  it("opens a history ballot through the known counterparts", () => {
    const secret = new Uint8Array(32).fill(5);
    const alias = (jid: string) =>
      PAIRS.flatMap((pair) =>
        pair.lid === jid ? [pair.pn] : pair.pn === jid ? [pair.lid] : [],
      );
    const vote = ballot(secret, CREATOR_LID, VOTER_LID, VOTER_PN);
    const lookup = () => ({ creatorJid: CREATOR, messageSecret: secret });
    expect(decryptHistoryVotes([vote], ME, lookup).undecrypted).toBe(1);
    const opened = decryptHistoryVotes([vote], ME, lookup, alias);
    expect(opened.undecrypted).toBe(0);
    expect(opened.ballots.get(POLL_ID)?.size).toBe(1);
  });

  it("seals our own vote with our LID when the poll creator is a LID", async () => {
    const { session, state, sock } = setup();
    sock.user.lid = "900000000000003:12@lid";
    state.creatorJid = CREATOR_LID;
    await session.vote({
      remote_id: GROUP,
      message_remote_id: POLL_ID,
      option_ids: [state.poll.options[0]!.id],
    } as Parameters<typeof session.vote>[0]);
    const vote = sock.calls[0]!.message.pollUpdateMessage!.vote!;
    const opened = decryptPollVote(
      { encPayload: vote.encPayload!, encIv: vote.encIv! },
      {
        pollEncKey: state.encKey!,
        pollCreatorJid: CREATOR_LID,
        pollMsgId: POLL_ID,
        voterJid: ME_LID,
      },
    );
    expect(opened.selectedOptions).toHaveLength(1);
  });
});
