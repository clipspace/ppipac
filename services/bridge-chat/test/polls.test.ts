import { describe, expect, it } from "vitest";

import {
  applyVote,
  closePoll,
  computeTotals,
  emptyPoll,
  normalizePollInput,
  normalizePollOptions,
  pollUuid,
} from "../src/polls.js";
import { normalizeTelegramPoll } from "../src/adapters/telegram.js";
import { normalizeDiscordPoll } from "../src/adapters/discord.js";
import { normalizeMatrixPollStart } from "../src/adapters/matrix.js";

describe("poll input normalization", () => {
  it("assigns deterministic option ids", () => {
    expect(normalizePollOptions(["A", "B"])).toEqual([
      { id: "opt-1", text: "A" },
      { id: "opt-2", text: "B" },
    ]);
    expect(
      normalizePollOptions([{ id: "pizza", text: "Pizza" }, { text: "Soup" }]),
    ).toEqual([
      { id: "pizza", text: "Pizza" },
      { id: "opt-2", text: "Soup" },
    ]);
  });

  it("keeps local poll ids and flags", () => {
    const input = normalizePollInput(
      {
        id: "local-1",
        question: "Lunch?",
        options: ["Pizza", "Soup"],
        multiple: true,
        anonymous: false,
        expires_at: "2026-01-02T00:00:00.000Z",
      },
      "fallback",
    );
    expect(input).toMatchObject({
      id: pollUuid("local-1"),
      question: "Lunch?",
      multiple: true,
      anonymous: false,
      expires_at: "2026-01-02T00:00:00.000Z",
    });
  });
});

describe("vote handling", () => {
  it("replaces a voter's previous selection and recomputes totals", () => {
    const input = normalizePollInput(
      { question: "Lunch?", options: ["Pizza", "Soup", "Wings"], multiple: true },
      "poll-1",
    );
    const poll = emptyPoll(input, false);
    const first = applyVote(poll, "u1", ["opt-1", "opt-2"], "Alice");
    expect(first.totals).toEqual([
      { option_id: "opt-1", count: 1 },
      { option_id: "opt-2", count: 1 },
      { option_id: "opt-3", count: 0 },
    ]);
    const second = applyVote(first, "u1", ["opt-3"], "Alice");
    expect(second.votes).toEqual([
      { option_id: "opt-3", voter_id: "u1", voter_name: "Alice", at: expect.any(String) },
    ]);
    expect(second.totals).toEqual([
      { option_id: "opt-1", count: 0 },
      { option_id: "opt-2", count: 0 },
      { option_id: "opt-3", count: 1 },
    ]);
  });

  it("ignores unknown options and duplicate selections", () => {
    const input = normalizePollInput(
      { question: "Lunch?", options: ["Pizza", "Soup"] },
      "poll-1",
    );
    const poll = applyVote(emptyPoll(input, false), "u1", ["opt-1", "opt-1", "nope"]);
    expect(poll.votes).toHaveLength(1);
    expect(poll.totals).toEqual([
      { option_id: "opt-1", count: 1 },
      { option_id: "opt-2", count: 0 },
    ]);
  });

  it("closes a poll while retaining totals", () => {
    const input = normalizePollInput(
      { question: "Lunch?", options: ["Pizza", "Soup"] },
      "poll-1",
    );
    const voted = applyVote(emptyPoll(input, true), "u1", ["opt-2"]);
    const closed = closePoll(voted);
    expect(closed.closed).toBe(true);
    expect(closed.totals).toEqual(computeTotals(closed.options, closed.votes));
  });
});

describe("native poll mapping", () => {
  it("maps Telegram option indexes to stable ids", () => {
    const poll = normalizeTelegramPoll({
      id: "tg-1",
      question: "Lunch?",
      options: [
        { text: "Pizza", voter_count: 2 },
        { text: "Soup", voter_count: 1 },
      ],
      is_anonymous: false,
      allows_multiple_answers: true,
    });
    expect(poll?.options[0]?.id).toBe("opt-1");
    expect(poll?.totals[0]).toEqual({ option_id: "opt-1", count: 2 });
    expect(poll?.anonymous).toBe(false);
    expect(poll?.multiple).toBe(true);
  });

  it("maps Discord answer ids and finalization", () => {
    const poll = normalizeDiscordPoll(
      {
        question: { text: "Lunch?" },
        answers: [
          { answer_id: "a", poll_media: { text: "Pizza" } },
          { answer_id: "b", poll_media: { text: "Soup" } },
        ],
        allow_multiselection: false,
        results: {
          is_finalized: false,
          answer_counts: [{ id: "b", count: 2 }],
        },
      },
      "msg-1",
    );
    expect(poll?.id).toBe(pollUuid("msg-1"));
    expect(poll?.closed).toBe(false);
    expect(poll?.totals).toEqual([
      { option_id: "a", count: 0 },
      { option_id: "b", count: 2 },
    ]);
  });

  it("maps Matrix MSC3381 disclosed polls", () => {
    const poll = normalizeMatrixPollStart({
      event_id: "$poll",
      content: {
        "org.matrix.msc3381.poll.start": {
          kind: "org.matrix.msc3381.poll.disclosed",
          max_selections: 1,
          question: { "org.matrix.msc1767.text": "Lunch?" },
          answers: [
            { id: "pizza", "org.matrix.msc1767.text": "Pizza" },
            { id: "soup", "org.matrix.msc1767.text": "Soup" },
          ],
        },
      },
    });
    expect(poll?.anonymous).toBe(false);
    expect(poll?.multiple).toBe(false);
    expect(poll?.native).toBe(true);
  });
});
