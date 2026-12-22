import { describe, expect, it } from "vitest";

import {
  normalizeEntry,
  normalizeWebhookPayload,
} from "../src/meta/normalize.js";
import {
  draftPollState,
  parseReactionVote,
  parseVoteText,
  renderPollCard,
} from "../src/meta/polls.js";

describe("Meta webhook normalization", () => {
  it("normalizes a Facebook Messenger text message with reply and quick reply", () => {
    const payload = {
      object: "page",
      entry: [
        {
          id: "page-1",
          time: 1_700_000_000_000,
          messaging: [
            {
              sender: { id: "psid-1" },
              recipient: { id: "page-1" },
              timestamp: 1_700_000_000_000,
              message: {
                mid: "mid-1",
                text: "hello",
                reply_to: { mid: "mid-0" },
                quick_reply: { payload: "ppipac-poll:poll-1:opt-1" },
              },
            },
          ],
        },
      ],
    };

    const entries = normalizeWebhookPayload(payload, "facebook");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.remote_id).toBe("page-1");
    expect(entries[0]?.events).toEqual([
      {
        kind: "message",
        chat_id: "psid-1",
        sender_id: "psid-1",
        timestamp: "2023-11-14T22:13:20.000Z",
        message_id: "mid-1",
        direction: "incoming",
        text: "hello",
        attachments: [],
        reply_to: "mid-0",
        quick_reply_payload: "ppipac-poll:poll-1:opt-1",
        is_echo: false,
        view_once: false,
        ephemeral: false,
      },
    ]);
  });

  it("normalizes attachments, echo direction, and ephemeral flags", () => {
    const entry = {
      id: "page-1",
      messaging: [
        {
          sender: { id: "page-1" },
          recipient: { id: "psid-1" },
          timestamp: 1_700_000_001_000,
          message: {
            mid: "mid-2",
            is_echo: true,
            is_ephemeral: true,
            attachments: [
              {
                type: "image",
                payload: {
                  url: "https://cdn.example/photo.jpg",
                  mime_type: "image/jpeg",
                },
              },
            ],
          },
        },
      ],
    };

    const normalized = normalizeEntry(entry, "facebook");
    expect(normalized?.events[0]).toMatchObject({
      kind: "message",
      chat_id: "psid-1",
      sender_id: "page-1",
      direction: "outgoing",
      is_echo: true,
      view_once: false,
      ephemeral: true,
      text: null,
      attachments: [
        {
          type: "image",
          url: "https://cdn.example/photo.jpg",
          mime_type: "image/jpeg",
          file_name: "photo.jpg",
        },
      ],
    });
  });

  it("normalizes Instagram reactions, reads, and delivery receipts", () => {
    const entry = {
      id: "ig-1",
      messaging: [
        {
          sender: { id: "igsid-1" },
          recipient: { id: "ig-1" },
          timestamp: 1_700_000_002_000,
          reaction: { mid: "mid-3", action: "react", emoji: "❤️" },
        },
        {
          sender: { id: "igsid-1" },
          recipient: { id: "ig-1" },
          timestamp: 1_700_000_003_000,
          read: { watermark: 1_700_000_002_500 },
        },
        {
          sender: { id: "igsid-1" },
          recipient: { id: "ig-1" },
          timestamp: 1_700_000_004_000,
          delivery: { mids: ["mid-4"], watermark: 1_700_000_003_500 },
        },
      ],
    };

    const normalized = normalizeEntry(entry, "instagram");
    expect(normalized?.events).toEqual([
      {
        kind: "reaction",
        chat_id: "igsid-1",
        sender_id: "igsid-1",
        message_id: "mid-3",
        emoji: "❤️",
        remove: false,
        timestamp: "2023-11-14T22:13:22.000Z",
      },
      {
        kind: "read",
        chat_id: "igsid-1",
        sender_id: "igsid-1",
        message_ids: [],
        watermark_ms: 1_700_000_002_500,
        timestamp: "2023-11-14T22:13:23.000Z",
      },
      {
        kind: "delivery",
        chat_id: "igsid-1",
        sender_id: "igsid-1",
        message_ids: ["mid-4"],
        watermark_ms: 1_700_000_003_500,
        timestamp: "2023-11-14T22:13:24.000Z",
      },
    ]);
  });

  it("ignores unrelated webhook objects safely", () => {
    expect(normalizeWebhookPayload({ object: "page" }, "facebook")).toEqual([]);
    expect(normalizeWebhookPayload(null, "facebook")).toEqual([]);
  });
});

describe("local poll parsing", () => {
  const options = [
    { id: "opt-1", text: "Alpha" },
    { id: "opt-2", text: "Beta" },
    { id: "opt-3", text: "Gamma" },
  ];

  it("parses numbers, comma lists, letters, and option text", () => {
    expect(parseVoteText("2", options, false)).toEqual(["opt-2"]);
    expect(parseVoteText("1, 3", options, true)).toEqual(["opt-1", "opt-3"]);
    expect(parseVoteText("1, 3", options, false)).toEqual(["opt-1"]);
    expect(parseVoteText("B", options, false)).toEqual(["opt-2"]);
    expect(parseVoteText("vote gamma", options, false)).toEqual(["opt-3"]);
    expect(parseVoteText("nonsense", options, false)).toEqual([]);
  });

  it("parses keycap digits and regional-indicator letters as reactions", () => {
    expect(parseReactionVote("1️⃣", options)).toBe("opt-1");
    expect(parseReactionVote("2️⃣", options)).toBe("opt-2");
    expect(parseReactionVote("🇨", options)).toBe("opt-3");
    expect(parseReactionVote("👍", options)).toBeNull();
  });

  it("renders a clearly labelled local poll card", () => {
    const poll = draftPollState({
      id: "poll-1",
      question: "Lunch?",
      options: [
        { id: "opt-1", text: "Pizza" },
        { id: "opt-2", text: "Sushi" },
      ],
      multiple: false,
      anonymous: true,
      expires_at: null,
      closed: false,
      native: false,
      totals: [],
    });
    const card = renderPollCard(poll);
    expect(card).toContain("ppipac local poll");
    expect(card).toContain("1. Pizza");
    expect(card).toContain("Anonymous: yes");
    expect(card).toContain("not a native");
    expect(card).toContain("never synced to Meta");
  });
});
