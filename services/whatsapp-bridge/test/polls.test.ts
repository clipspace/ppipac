import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildServer } from "../src/server.js";
import {
  emptyPoll,
  normalizePollInput,
  optionHash,
  optionIdsFromHashes,
  pollWithTotals,
  totalsFromBallots,
} from "../src/polls.js";
import { callEvent, chatExtras, contactEvent, groupEvent } from "../src/whatsapp/extras.js";
import {
  extractEphemeralInfo,
  extractMediaInfo,
  extractPoll,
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
      id: "poll-message-1",
      question: "Lunch?",
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "opt-2", text: "Sushi" },
      ],
      multiple: false,
      anonymous: true,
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

  it("returns null for invalid poll payloads", () => {
    expect(extractPoll({ pollCreationMessageV3: { name: "" } }, "x")).toBeNull();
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
      anonymous: true,
      expires_at: null,
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "custom", text: "Sushi" },
      ],
    });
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
    });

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
          anonymous: false,
        },
      },
    });
    expect(send.statusCode).toBe(200);
    expect(send.json().poll).toMatchObject({
      question: "Lunch?",
      native: true,
      multiple: false,
      anonymous: true,
      totals: [
        { option_id: "opt-1", count: 0 },
        { option_id: "opt-2", count: 0 },
      ],
    });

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
    expect(pollUpdate.data.poll.anonymous).toBe(true);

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
