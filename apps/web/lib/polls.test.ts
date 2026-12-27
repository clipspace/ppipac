import { describe, expect, it } from "vitest";

import type { Poll } from "@/lib/beta";
import { FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import {
  MAX_POLL_OPTIONS,
  canVoteInPoll,
  hasVoted,
  isPollClosed,
  pollCountsArePartial,
  pollOptionCounts,
  pollPercent,
  pollStatusLabel,
  pollTotalVotes,
  pollVoteDisplayState,
  pollVoteHint,
  pollVotersForOption,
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

  it("shows voter names on anonymous polls too", () => {
    // The user decision: always show names, like Beeper. `anonymous` is a
    // display flag, not a reason to discard the names we have.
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
    expect(voterNamesForOption(value, "a")).toEqual(["Alice"]);
  });
});

describe("poll state copy", () => {
  it("treats expiry as closed", () => {
    const value = poll({ expires_at: "2026-06-01T11:00:00Z" });
    expect(isPollClosed(value, NOW)).toBe(true);
    expect(pollStatusLabel(value, NOW)).toBe("Expired");
  });

  it("does not imply a bot can vote on a native poll", () => {
    const hint = pollVoteHint(poll({ native: true }), "whatsapp");
    expect(hint).toMatch(/WhatsApp/);
    expect(hint).toMatch(/cast here|paired account/i);
    expect(hint).not.toMatch(/cannot vote/i);
  });

  it("points read-only native polls at the network", () => {
    const hint = pollVoteHint(poll({ native: true }), "discord");
    expect(hint).toMatch(/Discord/);
    expect(hint).toMatch(/voting happens there/i);
  });

  it("says where local votes are counted", () => {
    expect(pollVoteHint(poll({ native: false }), "instagram")).toMatch(
      /local poll/i,
    );
  });
});

describe("poll vote gate", () => {
  const wa = FALLBACK_CAPABILITIES.whatsapp;

  it("lets a native WhatsApp poll accept a vote from this device", () => {
    expect(canVoteInPoll(poll({ native: true }), wa, "whatsapp")).toBe(true);
  });

  it("needs the native_polls capability even on WhatsApp", () => {
    expect(
      canVoteInPoll(
        poll({ native: true }),
        { ...wa, native_polls: false },
        "whatsapp",
      ),
    ).toBe(false);
  });

  it("keeps native polls on sources without a vote API read-only", () => {
    for (const source of ["telegram", "discord", "slack", "matrix"] as const) {
      expect(
        canVoteInPoll(
          poll({ native: true }),
          FALLBACK_CAPABILITIES[source],
          source,
        ),
        source,
      ).toBe(false);
    }
  });

  it("lets local polls accept a vote where local_polls is advertised", () => {
    expect(
      canVoteInPoll(poll({ native: false }), FALLBACK_CAPABILITIES.instagram, "instagram"),
    ).toBe(true);
    expect(
      canVoteInPoll(poll({ native: false }), { ...wa, local_polls: false }, "whatsapp"),
    ).toBe(false);
  });

  it("lets Instagram native polls vote only with native_polls and an account", () => {
    const ig = { ...FALLBACK_CAPABILITIES.instagram, native_polls: true };
    expect(
      canVoteInPoll(poll({ native: true }), ig, "instagram", {
        accountBacked: true,
      }),
    ).toBe(true);
    expect(
      canVoteInPoll(poll({ native: true }), ig, "instagram"),
    ).toBe(false);
    expect(
      canVoteInPoll(poll({ native: true }), FALLBACK_CAPABILITIES.instagram, "instagram", {
        accountBacked: true,
      }),
    ).toBe(false);
  });

  it("closes the gate for closed, expired, already-voted and disabled polls", () => {
    expect(canVoteInPoll(poll({ closed: true }), wa, "whatsapp")).toBe(false);
    expect(
      canVoteInPoll(
        poll({ expires_at: "2026-06-01T11:00:00Z" }),
        wa,
        "whatsapp",
        { now: NOW },
      ),
    ).toBe(false);
    expect(
      canVoteInPoll(
        poll({
          votes: [{ option_id: "a", voter_id: "me", at: "2026-06-01T10:00:00Z" }],
        }),
        wa,
        "whatsapp",
        { voted: true },
      ),
    ).toBe(false);
    expect(
      canVoteInPoll(poll({}), wa, "whatsapp", { disabled: true }),
    ).toBe(false);
  });
});

describe("poll vote display state", () => {
  it("shows an interactive ballot when voting is open", () => {
    expect(
      pollVoteDisplayState(poll({}), { canVote: true, voted: false }),
    ).toBe("open");
  });

  it("settles after a vote while the poll is still open", () => {
    expect(
      pollVoteDisplayState(poll({}), { canVote: false, voted: true }),
    ).toBe("voted");
  });

  it("shows results only when the source cannot vote", () => {
    expect(
      pollVoteDisplayState(poll({}), { canVote: false, voted: false }),
    ).toBe("readonly");
  });

  it("lets closure win over an earlier vote", () => {
    expect(
      pollVoteDisplayState(poll({ closed: true }), {
        canVote: false,
        voted: true,
      }),
    ).toBe("readonly");
    expect(
      pollVoteDisplayState(poll({ expires_at: "2026-06-01T11:00:00Z" }), {
        canVote: false,
        voted: true,
        now: NOW,
      }),
    ).toBe("readonly");
  });
});

describe("voter names", () => {
  it("shows native voters for anonymous polls too", () => {
    const value = poll({
      native: true,
      anonymous: true,
      voters: [
        { id: "1@s.whatsapp.net", name: "Ada", options: ["a"] },
        { id: "2@s.whatsapp.net", name: "Grace", options: ["a", "b"] },
        { id: "3@s.whatsapp.net", name: "  ", options: ["b"] },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual(["Ada", "Grace"]);
    expect(voterNamesForOption(value, "b")).toEqual(["Grace"]);
    expect(pollVotersForOption(value, "b").map((voter) => voter.id)).toEqual([
      "2@s.whatsapp.net",
      "3@s.whatsapp.net",
    ]);
  });

  it("merges local votes by voter id and keeps the native name", () => {
    const value = poll({
      voters: [{ id: "u1", name: "Ada", options: ["a"] }],
      votes: [
        { option_id: "a", voter_id: "u1", voter_name: "Ada", at: NOW.toISOString() },
        {
          option_id: "a",
          voter_id: "u1",
          voter_name: "Ada again",
          at: NOW.toISOString(),
        },
        {
          option_id: "a",
          voter_id: "u2",
          voter_name: "Grace",
          at: NOW.toISOString(),
        },
        { option_id: "a", voter_id: "u3", at: NOW.toISOString() },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual(["Ada", "Grace"]);
  });

  it("keeps different voters who share a display name", () => {
    const value = poll({
      voters: [
        { id: "1@s.whatsapp.net", name: "Ada", options: ["a"] },
        { id: "2@s.whatsapp.net", name: "Ada", options: ["a"] },
      ],
      votes: [
        {
          option_id: "a",
          voter_id: "3@s.whatsapp.net",
          voter_name: "Ada",
          at: NOW.toISOString(),
        },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual(["Ada", "Ada", "Ada"]);
  });

  it("falls back to the name when a voter id is missing", () => {
    const value = poll({
      votes: [
        {
          option_id: "a",
          voter_id: "",
          voter_name: " Ada ",
          at: NOW.toISOString(),
        },
        {
          option_id: "a",
          voter_id: "",
          voter_name: "Ada",
          at: NOW.toISOString(),
        },
        {
          option_id: "a",
          voter_id: "",
          voter_name: "Grace",
          at: NOW.toISOString(),
        },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual(["Ada", "Grace"]);
  });

  it("returns nothing for an anonymous poll with no known names", () => {
    const value = poll({
      native: true,
      anonymous: true,
      totals: [{ option_id: "a", count: 3 }],
    });
    expect(voterNamesForOption(value, "a")).toEqual([]);
  });
});

describe("partial native tallies", () => {
  it("labels only flagged polls as partial", () => {
    expect(pollCountsArePartial(poll({ native: true }))).toBe(false);
    expect(
      pollCountsArePartial(poll({ native: true, counts_partial: true })),
    ).toBe(true);
  });

  it("shows per-option counts and percentages for an anonymous native poll", () => {
    const value = poll({
      native: true,
      anonymous: true,
      counts_partial: true,
      totals: [
        { option_id: "a", count: 7 },
        { option_id: "b", count: 3 },
      ],
    });
    const counts = pollOptionCounts(value);
    expect(counts).toEqual({ a: 7, b: 3 });
    expect(pollTotalVotes(value)).toBe(10);
    expect(pollPercent(counts.a ?? 0, 10)).toBe(70);
    expect(pollPercent(counts.b ?? 0, 10)).toBe(30);
    expect(voterNamesForOption(value, "a")).toEqual([]);
    expect(pollCountsArePartial(value)).toBe(true);
  });
});
