import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import {
  applyDecryptedBallot,
  emptyPoll,
  normalizePollInput,
  optionHash,
  optionIdsFromHashes,
  pollUuid,
  pollWithBallots,
  pollWithTotals,
  totalsFromBallots,
  votersFromBallots,
  withVoterNames,
} from "../src/polls.js";
import {
  callEvent,
  chatExtras,
  contactEvent,
  groupEvent,
  reactionEvent,
} from "../src/whatsapp/extras.js";
import {
  extractEphemeralInfo,
  extractMediaInfo,
  extractPoll,
  extractPollSecret,
  extractPollUpdate,
  extractPollVoteHashes,
  messageKindFromContent,
  pollTotalsFromHashes,
} from "../src/whatsapp/normalize.js";
import type {
  BridgeEventDataMap,
  BridgePoll,
  EventEnvelope,
} from "../src/types.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

const TOKEN = "test-bridge-token";
const USER_ID = "2f1c0000-0000-4000-8000-000000000030";

describe("poll normalization", () => {
  const content = {
    pollCreationMessageV3: {
      name: "Lunch?",
      options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
      selectableOptionsCount: 1,
    },
  };

  it("maps a single-choice poll creation", () => {
    const poll = extractPoll(content, "poll-message-1");
    expect(poll).not.toBeNull();
    expect(poll).toMatchObject({
      id: pollUuid("poll-message-1"),
      question: "Lunch?",
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "opt-2", text: "Sushi" },
      ],
      multiple: false,
      // Plain WhatsApp polls expose who voted; only `hideParticipantName`
      // makes one anonymous.
      anonymous: false,
      expires_at: null,
      closed: false,
      native: true,
      votes: [],
      totals: [
        { option_id: "opt-1", count: 0 },
        { option_id: "opt-2", count: 0 },
      ],
    });
    expect(messageKindFromContent(content)).toBe("poll");
  });

  it("unwraps the V4 future-proof envelope and newer schema versions", () => {
    const inner = {
      name: "Which day?",
      options: [{ optionName: "Monday" }, { optionName: "Friday" }],
      selectableOptionsCount: 1,
    };
    // WhatsApp Web wraps single-choice polls in a V4 future-proof message.
    const wrapped = { pollCreationMessageV4: { message: { pollCreationMessage: inner } } };
    expect(extractPoll(wrapped, "poll-v4")).toMatchObject({
      question: "Which day?",
      multiple: false,
      native: true,
    });
    expect(messageKindFromContent(wrapped)).toBe("poll");

    for (const key of ["pollCreationMessageV5", "pollCreationMessageV6"]) {
      const content = { [key]: inner };
      expect(extractPoll(content, "poll-new")).toMatchObject({
        question: "Which day?",
        native: true,
      });
      expect(messageKindFromContent(content)).toBe("poll");
    }
  });

  it("reads the message secret from the outer envelope of a wrapped poll", () => {
    const secret = new Uint8Array(32).fill(9);
    const wrapped = {
      pollCreationMessageV4: {
        message: {
          pollCreationMessage: {
            name: "Which day?",
            options: [{ optionName: "Monday" }, { optionName: "Friday" }],
            selectableOptionsCount: 1,
          },
        },
      },
      messageContextInfo: { messageSecret: secret },
    };
    expect(extractPollSecret(wrapped)).toEqual(secret);
    expect(extractPollSecret({ pollCreationMessageV4: wrapped.pollCreationMessageV4 })).toBeNull();
  });

  it("maps multi-select polls (selectableCount 0)", () => {
    const poll = extractPoll(
      {
        pollCreationMessage: {
          name: "Pick any",
          options: [{ optionName: "A" }, { optionName: "B" }, { optionName: "C" }],
          selectableOptionsCount: 0,
        },
      },
      "poll-message-2",
    );
    expect(poll?.multiple).toBe(true);
  });

  it("only calls a poll anonymous when WhatsApp hides the voters", () => {
    const hidden = extractPoll(
      {
        pollCreationMessageV3: {
          name: "Lunch?",
          options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
          selectableOptionsCount: 1,
          hideParticipantName: true,
        },
      },
      "poll-anon",
    );
    expect(hidden?.anonymous).toBe(true);

    const named = extractPoll(
      {
        pollCreationMessageV3: {
          name: "Lunch?",
          options: [{ optionName: "Pizza" }, { optionName: "Sushi" }],
          selectableOptionsCount: 1,
        },
      },
      "poll-named",
    );
    expect(named?.anonymous).toBe(false);
    // Either way the bridge never learns a voter name from a ballot.
    expect(named?.votes).toEqual([]);
  });

  it("returns null for invalid poll payloads", () => {    expect(extractPoll({ pollCreationMessageV3: { name: "" } }, "x")).toBeNull();
    expect(
      extractPoll(
        {
          pollCreationMessageV3: {
            name: "Only one",
            options: [{ optionName: "A" }],
            selectableOptionsCount: 1,
          },
        },
        "x",
      ),
    ).toBeNull();
  });

  it("normalizes poll input deterministically", () => {
    const input = normalizePollInput(
      {
        question: "Lunch?",
        options: ["Pizza", { id: "custom", text: "Sushi" }],
        multiple: true,
      },
      "fallback-id",
    );
    expect(input).toMatchObject({
      id: "fallback-id",
      multiple: true,
      // WhatsApp's wire default is public votes.
      anonymous: false,
      expires_at: null,
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "custom", text: "Sushi" },
      ],
    });
  });

  it("keeps voters for default polls and for anonymous ones", () => {
    const input = normalizePollInput(
      { question: "Lunch?", options: ["Pizza", "Sushi"] },
      "poll-default",
    );
    expect(input.anonymous).toBe(false);
    const poll = emptyPoll(input, { native: true });
    const ballots = new Map([["voter-a@s.whatsapp.net", ["opt-1"]]]);
    expect(votersFromBallots(poll, ballots)).toEqual([
      { id: "voter-a@s.whatsapp.net", options: ["opt-1"] },
    ]);
    // Hiding names is a display flag, not a reason to throw the ballots away:
    // the UI decides what to show and counts stay attributable internally.
    expect(votersFromBallots({ ...poll, anonymous: true }, ballots)).toEqual([
      { id: "voter-a@s.whatsapp.net", options: ["opt-1"] },
    ]);

    const hidden = normalizePollInput(
      { question: "Lunch?", options: ["Pizza", "Sushi"], anonymous: true },
      "poll-anon",
    );
    expect(hidden.anonymous).toBe(true);
  });

  it("fills voter names without replacing known ones", () => {
    const poll = {
      ...emptyPoll(
        normalizePollInput({ question: "Lunch?", options: ["Pizza", "Sushi"] }, "p"),
        { native: true },
      ),
      voters: [
        { id: "voter-a@s.whatsapp.net", options: ["opt-1"] },
        { id: "voter-b@s.whatsapp.net", name: "Already", options: ["opt-2"] },
        { id: "voter-c@s.whatsapp.net", options: ["opt-1"] },
      ],
    };
    const names = new Map([
      ["voter-a@s.whatsapp.net", "  Ada  "],
      ["voter-b@s.whatsapp.net", "Replaced?"],
      ["voter-c@s.whatsapp.net", "   "],
    ]);
    const named = withVoterNames(poll, (id) => names.get(id));
    expect(named.voters).toEqual([
      { id: "voter-a@s.whatsapp.net", name: "Ada", options: ["opt-1"] },
      { id: "voter-b@s.whatsapp.net", name: "Already", options: ["opt-2"] },
      { id: "voter-c@s.whatsapp.net", options: ["opt-1"] },
    ]);
    // Nothing resolvable: the same object comes back, no empty names added.
    expect(withVoterNames(poll, () => undefined)).toBe(poll);
  });

  it("keeps a counted ballot when a hash resolves to no known option", () => {
    const poll = extractPoll(content, "poll-message-1");
    if (poll === null) throw new Error("poll missing");
    const ballots = new Map([["voter-a", ["opt-1"]]]);
    // An unresolvable hash is not a retraction: the voter's ballot stays.
    const kept = applyDecryptedBallot(
      poll.options,
      ballots,
      "voter-a",
      [optionHash("option that no longer exists")],
    );
    expect(kept.get("voter-a")).toEqual(["opt-1"]);
    // A ballot with no options is, and replaces the previous selection.
    expect(applyDecryptedBallot(poll.options, ballots, "voter-a", []).has("voter-a")).toBe(
      false,
    );
    expect(
      applyDecryptedBallot(poll.options, ballots, "voter-a", [optionHash("Sushi")]).get(
        "voter-a",
      ),
    ).toEqual(["opt-2"]);
  });

  it("resolves WhatsApp vote hashes to stable option ids", () => {
    const poll = extractPoll(content, "poll-message-1");
    if (poll === null) throw new Error("poll missing");
    const hashes = [optionHash("Pizza"), optionHash("nope")];
    expect(optionIdsFromHashes(poll.options, hashes)).toEqual(["opt-1"]);
    expect(pollTotalsFromHashes(poll, [optionHash("Sushi")])).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 1 },
    ]);
    expect(
      totalsFromBallots(
        poll.options,
        new Map([
          ["voter-a", ["opt-1"]],
          ["voter-b", ["opt-1", "opt-2"]],
        ]),
      ),
    ).toEqual([
      { option_id: "opt-1", count: 2 },
      { option_id: "opt-2", count: 1 },
    ]);
  });

  it("keeps who voted for what, anonymous or not", () => {
    const poll = extractPoll(content, "poll-message-1");
    if (poll === null) throw new Error("poll missing");
    const ballots = new Map([
      ["voter-b@s.whatsapp.net", ["opt-2"]],
      ["voter-a@s.whatsapp.net", ["opt-1"]],
    ]);
    const counted = pollWithBallots(poll, ballots);
    expect(counted.totals).toEqual([
      { option_id: "opt-1", count: 1 },
      { option_id: "opt-2", count: 1 },
    ]);
    expect(counted.voters).toEqual([
      { id: "voter-a@s.whatsapp.net", options: ["opt-1"] },
      { id: "voter-b@s.whatsapp.net", options: ["opt-2"] },
    ]);
    // A poll that hides voter names still counts the same ballots; only the
    // display changes.
    expect(pollWithBallots({ ...poll, anonymous: true }, ballots).voters).toEqual(
      counted.voters,
    );
  });

  it("maps poll ids to the server's UUID contract", () => {
    const uuidRe =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    // The server deserializes Poll.id as a Uuid; WhatsApp message ids and mock
    // ids are not UUIDs, so extractPoll must map them deterministically.
    const first = extractPoll(content, "poll-message-1");
    expect(first?.id).toMatch(uuidRe);
    expect(first?.id).toBe(pollUuid("poll-message-1"));
    expect(extractPoll(content, "poll-message-1")?.id).toBe(first?.id);
    expect(extractPoll(content, "poll-message-2")?.id).not.toBe(first?.id);

    // A real UUID (sent by the server for a native poll) passes through.
    const serverId = "2f1c0000-0000-4000-8000-000000000070";
    expect(
      emptyPoll(
        normalizePollInput({ question: "Q?", options: ["A", "B"] }, "ignored"),
        { id: serverId, native: true },
      ).id,
    ).toBe(serverId);
  });

  it("serializes poll state without losing fields", () => {
    const poll = pollWithTotals(
      emptyPoll(
        normalizePollInput(
          { question: "Lunch?", options: ["Pizza", "Sushi"], multiple: false },
          "poll-1",
        ),
        { native: true },
      ),
      [
        { option_id: "opt-1", count: 2 },
        { option_id: "opt-2", count: 0 },
      ],
    );
    const roundTripped = JSON.parse(JSON.stringify(poll)) as BridgePoll;
    expect(roundTripped).toEqual(poll);
    expect(roundTripped.native).toBe(true);
    expect(roundTripped.totals[0]).toEqual({ option_id: "opt-1", count: 2 });
  });
});

describe("poll update extraction", () => {
  it("extracts the encrypted ballot and target poll id", () => {
    const update = extractPollUpdate({
      pollUpdateMessage: {
        pollCreationMessageKey: { id: "poll-message-1" },
        vote: {
          encPayload: new Uint8Array([1, 2, 3]),
          encIv: new Uint8Array([4, 5, 6]),
        },
        senderTimestampMs: 1_700_000_000_000,
      },
    });
    expect(update?.pollMessageId).toBe("poll-message-1");
    expect(update?.vote.encPayload).toEqual(new Uint8Array([1, 2, 3]));
    expect(update?.timestampMs).toBe(1_700_000_000_000);
  });

  it("reads SHA-256 hashes from a decrypted vote", () => {
    const hashes = extractPollVoteHashes({
      selectedOptions: [new Uint8Array([0xab, 0xcd])],
    });
    expect(hashes).toEqual(["abcd"]);
  });
});

describe("ephemeral, voice, and extra surfaces", () => {
  it("detects disappearing-message wrappers and timers", () => {
    const wrapped = extractEphemeralInfo({
      ephemeralMessage: {
        message: {
          extendedTextMessage: {
            text: "secret",
            contextInfo: { expiration: 86_400 },
          },
        },
      },
    });
    expect(wrapped).toEqual({ ephemeral: true, durationSeconds: 86_400 });

    const chatTimer = extractEphemeralInfo({ conversation: "hi" }, 604_800);
    expect(chatTimer).toEqual({ ephemeral: true, durationSeconds: 604_800 });

    const viewOnce = extractEphemeralInfo({
      viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } },
    });
    expect(viewOnce).toEqual({ ephemeral: false, durationSeconds: null });
  });

  it("keeps audio duration and waveform metadata", () => {
    const info = extractMediaInfo({
      audioMessage: {
        ptt: true,
        seconds: 7,
        mimetype: "audio/ogg",
        waveform: new Uint8Array([1, 2, 3]),
      },
    });
    expect(info).toMatchObject({
      kind: "audio",
      durationMs: 7_000,
      voiceNote: true,
      waveform: "AQID",
    });
    // No transcription is ever invented: WhatsApp linked devices expose no
    // transcript, so no transcript field may appear in the normalized media.
    expect(info).not.toHaveProperty("transcription");
  });

  it("does not invent a waveform when WhatsApp sent none", () => {
    const info = extractMediaInfo({
      audioMessage: { ptt: true, seconds: 3, mimetype: "audio/ogg" },
    });
    expect(info).toMatchObject({ kind: "audio", durationMs: 3_000 });
    expect(info?.waveform ?? null).toBeNull();
  });

  it("strips MIME parameters the server does not accept", () => {
    // WhatsApp commonly sends `audio/ogg; codecs=opus`, but the server
    // matches exact MIME types and would reject the upload with 400.
    const info = extractMediaInfo({
      audioMessage: {
        ptt: true,
        seconds: 2,
        mimetype: "audio/ogg; codecs=opus",
      },
    });
    expect(info?.mimeType).toBe("audio/ogg");

    const plain = extractMediaInfo({
      imageMessage: { mimetype: "image/jpeg; name=photo.jpg", width: 1, height: 1 },
    });
    expect(plain?.mimeType).toBe("image/jpeg");
  });

  it("marks the account's own reactions with from_me", () => {
    const own = reactionEvent(
      "15551234567@s.whatsapp.net",
      "msg-1",
      {
        text: "👍",
        key: { remoteJid: "15551234567@s.whatsapp.net", fromMe: true },
        senderTimestampMs: 1_700_000_000_000,
      },
    );
    expect(own).toMatchObject({
      chat_remote_id: "15551234567@s.whatsapp.net",
      message_remote_id: "msg-1",
      emoji: "👍",
      from_me: true,
      sender_remote_id: "15551234567@s.whatsapp.net",
    });
    expect(own.timestamp).toBe(new Date(1_700_000_000_000).toISOString());

    const other = reactionEvent("1203630@g.us", "msg-2", {
      text: "❤️",
      key: {
        remoteJid: "1203630@g.us",
        participant: "15550001111@s.whatsapp.net",
        fromMe: false,
      },
      senderTimestampMs: 1_700_000_000_000,
    });
    expect(other.from_me).toBe(false);
    expect(other.sender_remote_id).toBe("15550001111@s.whatsapp.net");

    const removed = reactionEvent("15551234567@s.whatsapp.net", "msg-3", {
      text: "",
      key: { remoteJid: "15551234567@s.whatsapp.net", fromMe: true },
      senderTimestampMs: 1_700_000_000_000,
    });
    expect(removed).toMatchObject({ emoji: "", remove: true, from_me: true });
  });

  it("maps contact avatars, group participants, chat flags, and calls", () => {
    expect(
      contactEvent({
        id: "15551234567@s.whatsapp.net",
        notify: "Ada",
        imgUrl: "https://example.invalid/avatar.jpg",
        status: "building things",
      }),
    ).toMatchObject({
      remote_id: "15551234567@s.whatsapp.net",
      name: "Ada",
      avatar_url: "https://example.invalid/avatar.jpg",
      status_text: "building things",
    });

    const group = groupEvent({
      id: "1203630@g.us",
      subject: "Team",
      announce: true,
      restrict: false,
      size: 2,
      ephemeralDuration: 86_400,
      participants: [
        { id: "1@s.whatsapp.net", admin: "superadmin" },
        { id: "2@s.whatsapp.net", admin: null },
      ],
    });
    expect(group).toMatchObject({
      remote_id: "1203630@g.us",
      subject: "Team",
      announce: true,
      ephemeral_seconds: 86_400,
      participants: [
        { remote_id: "1@s.whatsapp.net", admin: "superadmin" },
        { remote_id: "2@s.whatsapp.net", admin: null },
      ],
    });

    expect(
      chatExtras({
        id: "1203630@g.us",
        archived: true,
        pinned: 1_700_000_000,
        muteEndTime: 1_700_000_000,
        ephemeralExpiration: 86_400,
      }),
    ).toMatchObject({
      archived: true,
      pinned: true,
      ephemeral_seconds: 86_400,
      // `muteEndTime` is epoch milliseconds, so 1_700_000_000 seconds becomes
      // 1_700_000_000_000 ms, i.e. this instant.
      muted_until: "2023-11-14T22:13:20.000Z",
    });

    // "Not muted" is a statement, not silence: the key must be present and
    // null so the server can clear a mute the phone just dropped.
    const unmuted = chatExtras({ id: "1203630@g.us", muteEndTime: null });
    expect(unmuted).toHaveProperty("muted_until", null);
    expect(chatExtras({ id: "1203630@g.us" })).toHaveProperty(
      "muted_until",
      null,
    );

    const call = callEvent({
      chatId: "1203630@g.us",
      groupJid: "1203630@g.us",
      from: "15551234567@s.whatsapp.net",
      id: "call-1",
      date: new Date("2026-12-03T10:00:00.000Z"),
      isGroup: true,
      isVideo: false,
      status: "offer",
      offline: false,
    });
    expect(call).toMatchObject({
      chat_remote_id: "1203630@g.us",
      call_id: "call-1",
      is_group: true,
      is_video: false,
      status: "offer",
    });
    expect(call).not.toHaveProperty("audio");
  });
});

let app: ReturnType<typeof buildServer>;
let collector: Awaited<ReturnType<typeof startEventCollector>>;

beforeAll(async () => {
  app = buildServer(testConfig());
  collector = await startEventCollector();
});

afterAll(async () => {
  await app?.close();
  await collector?.close();
});

function isType<T extends keyof BridgeEventDataMap>(
  event: EventEnvelope,
  type: T,
): event is EventEnvelope<T> {
  return event.type === type;
}

describe("mock poll and reaction routes", () => {
  it("sends a poll, echoes it, and emits a poll update", async () => {
    const start = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/start`,
      headers: { "x-bridge-token": TOKEN },
      payload: { event_url: collector.url, internal_base_url: collector.url },
    });
    expect(start.statusCode).toBe(200);

    await waitFor(() =>
      collector.events.some(
        (event) => isType(event, "connection") && event.data.state === "connected",
      ),
    );

    const send = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: {
          question: "Lunch?",
          options: ["Pizza", "Sushi"],
          multiple: false,
        },
      },
    });
    expect(send.statusCode).toBe(200);
    expect(send.json().poll).toMatchObject({
      question: "Lunch?",
      native: true,
      multiple: false,
      // Omitting `anonymous` defaults to public votes, like WhatsApp/Beeper.
      anonymous: false,
      totals: [
        { option_id: "opt-1", count: 0 },
        { option_id: "opt-2", count: 0 },
      ],
    });
    const sentPollId = send.json().poll.id as string;
    expect(sentPollId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    await waitFor(() =>
      collector.events.some(
        (event) => isType(event, "message") && event.data.message.kind === "poll",
      ),
    );
    await waitFor(() =>
      collector.events.some(
        (event) =>
          isType(event, "poll_update") &&
          event.data.poll.totals[0]?.count === 1,
      ),
    );

    const pollUpdate = collector.events.find((event) =>
      isType(event, "poll_update"),
    );
    expect(pollUpdate).toBeDefined();
    if (pollUpdate === undefined || !isType(pollUpdate, "poll_update")) {
      throw new Error("missing poll update");
    }
    expect(pollUpdate.data.poll.votes).toEqual([]);
    expect(pollUpdate.data.poll.anonymous).toBe(false);
    expect(pollUpdate.data.poll.id).toBe(sentPollId);

    // Callers can still explicitly ask for a genuinely anonymous poll.
    const hidden = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: {
          question: "Secret lunch?",
          options: ["Pizza", "Sushi"],
          multiple: false,
          anonymous: true,
        },
      },
    });
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json().poll.anonymous).toBe(true);

    const react = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/react`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "mock-message",
        emoji: "👍",
      },
    });
    expect(react.statusCode).toBe(200);

    const vote = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/vote`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "mock-message",
        option_ids: ["opt-1"],
      },
    });
    expect(vote.statusCode).toBe(409);
    expect(vote.json().error.code).toBe("unsupported_capability");

    const close = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/messages/poll/close`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        message_remote_id: "mock-message",
      },
    });
    expect(close.statusCode).toBe(409);

    const picture = await app.inject({
      method: "GET",
      url: `/sessions/${USER_ID}/profile-picture?remote_id=${encodeURIComponent(
        "15551234567@s.whatsapp.net",
      )}`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(picture.statusCode).toBe(200);
    expect(picture.json()).toEqual({
      remote_id: "15551234567@s.whatsapp.net",
      url: null,
    });

    const stop = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/stop`,
      headers: { "x-bridge-token": TOKEN },
    });
    expect(stop.statusCode).toBe(200);
  });

  it("rejects polls with too few options", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/sessions/${USER_ID}/send`,
      headers: { "x-bridge-token": TOKEN },
      payload: {
        remote_id: "15551234567@s.whatsapp.net",
        text: null,
        reply_to_remote_id: null,
        view_once: false,
        media: null,
        poll: { question: "One?", options: ["Only"] },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe("bad_request");
  });
});
