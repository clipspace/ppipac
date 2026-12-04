import { describe, expect, it } from "vitest";

import type { Poll } from "@/lib/beta";
import {
  MAX_POLL_OPTIONS,
  hasVoted,
  isPollClosed,
  pollOptionCounts,
  pollPercent,
  pollStatusLabel,
  pollTotalVotes,
  pollVoteHint,
  voterNamesForOption,
  selectedOptionIds,
  validatePollDraft,
} from "@/lib/polls";

const NOW = new Date("2026-06-01T12:00:00Z");

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "poll-1",
    question: "Where?",
    options: [
      { id: "a", text: "Park" },
      { id: "b", text: "Cafe" },
    ],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: false,
    votes: [],
    totals: [],
    ...overrides,
  };
}

describe("validatePollDraft", () => {
  it("accepts a valid poll and trims values", () => {
    const result = validatePollDraft(
      {
        question: "  Where should we meet?  ",
        options: ["  Park ", "Cafe"],
        multiple: false,
        anonymous: true,
        expiresAt: "2026-06-02T12:00",
      },
      NOW,
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.question).toBe("Where should we meet?");
      expect(result.request.options).toEqual(["Park", "Cafe"]);
      expect(result.request.anonymous).toBe(true);
      expect(result.request.expires_at).toMatch(/^2026-06-0[12]T/);
    }
  });

  it("rejects an empty question and too few options", () => {
    const result = validatePollDraft(
      {
        question: "  ",
        options: ["Park", ""],
        multiple: false,
        anonymous: false,
        expiresAt: "",
      },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.question).toMatch(/question/i);
      expect(result.errors["option-1"]).toMatch(/text/i);
    }
  });

  it("rejects duplicate options regardless of case", () => {
    const result = validatePollDraft(
      {
        question: "Pick",
        options: ["Park", "park"],
        multiple: false,
        anonymous: false,
        expiresAt: "",
      },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors["option-1"]).toMatch(/different/i);
  });

  it("rejects more than the maximum number of options", () => {
    const result = validatePollDraft(
      {
        question: "Pick",
        options: Array.from({ length: MAX_POLL_OPTIONS + 1 }, (_, index) => `Option ${index}`),
        multiple: false,
        anonymous: false,
        expiresAt: "",
      },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.options).toMatch(/at most/i);
  });

  it("rejects an expiry in the past", () => {
    const result = validatePollDraft(
      {
        question: "Pick",
        options: ["Park", "Cafe"],
        multiple: false,
        anonymous: false,
        expiresAt: "2026-05-01T12:00",
      },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.expiresAt).toMatch(/future/i);
  });
});

describe("poll totals", () => {
  it("counts votes when totals are absent", () => {
    const value = poll({
      votes: [
        { option_id: "a", voter_id: "u1", at: "2026-06-01T10:00:00Z" },
        { option_id: "a", voter_id: "u2", at: "2026-06-01T10:01:00Z" },
        { option_id: "b", voter_id: "u3", at: "2026-06-01T10:02:00Z" },
      ],
    });
    expect(pollOptionCounts(value)).toEqual({ a: 2, b: 1 });
    expect(pollTotalVotes(value)).toBe(3);
    expect(pollPercent(2, 3)).toBe(67);
  });

  it("prefers server totals for native polls", () => {
    const value = poll({
      native: true,
      votes: [],
      totals: [
        { option_id: "a", count: 7 },
        { option_id: "b", count: 3 },
      ],
    });
    expect(pollTotalVotes(value)).toBe(10);
  });

  it("finds a voter's selected options", () => {
    const value = poll({
      multiple: true,
      votes: [
        { option_id: "a", voter_id: "me", at: "2026-06-01T10:00:00Z" },
        { option_id: "b", voter_id: "me", at: "2026-06-01T10:01:00Z" },
        { option_id: "a", voter_id: "other", at: "2026-06-01T10:02:00Z" },
      ],
    });
    expect(selectedOptionIds(value, "me")).toEqual(["a", "b"]);
    expect(hasVoted(value, "me")).toBe(true);
    expect(hasVoted(value, "nobody")).toBe(false);
  });

  it("hides voter names on anonymous polls", () => {
    const value = poll({
      anonymous: true,
      votes: [
        {
          option_id: "a",
          voter_id: "u1",
          voter_name: "Alice",
          at: "2026-06-01T10:00:00Z",
        },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual([]);
  });
});

describe("poll state copy", () => {
  it("treats expiry as closed", () => {
    const value = poll({ expires_at: "2026-06-01T11:00:00Z" });
    expect(isPollClosed(value, NOW)).toBe(true);
    expect(pollStatusLabel(value, NOW)).toBe("Expired");
  });

  it("does not imply a bot can vote on a native poll", () => {
    const hint = pollVoteHint(poll({ native: true }), "discord");
    expect(hint).toMatch(/Discord/);
    expect(hint).toMatch(/bot cannot vote/i);
  });

  it("says where local votes are counted", () => {
    expect(pollVoteHint(poll({ native: false }), "instagram")).toMatch(
      /local poll/i,
    );
  });
});
