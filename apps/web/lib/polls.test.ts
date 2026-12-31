import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import { PollCard } from "@/components/poll-card";
import type { Poll } from "@/lib/beta";
import { I18nProvider } from "@/lib/i18n/provider";
import { FALLBACK_CAPABILITIES } from "@/lib/capabilities";
import {
  MAX_POLL_OPTIONS,
  MAX_POLL_OPTION,
  applyPollVote,
  ballotToSend,
  canCastPollVote,
  canClosePoll,
  canVoteInPoll,
  hasVoted,
  isPollClosed,
  isPollExpired,
  mergePollTotals,
  mergePollUpdate,
  nextPollBallot,
  normalizePoll,
  normalizePollDirectory,
  pollAvatarStack,
  pollChoiceShape,
  pollCountLabel,
  pollCountsArePartial,
  pollDirectoryName,
  pollDraftErrorKey,
  pollDraftSupportsExpiry,
  pollExpired,
  pollExpiryLabel,
  pollExpiryText,
  pollFooter,
  pollFromResponse,
  pollHint,
  pollIsOpen,
  pollKnownVoterCount,
  pollMaxSelections,
  pollOptionCounts,
  pollOptionPercentages,
  pollOptionRows,
  pollPercent,
  pollPrompt,
  pollStatusLabel,
  pollTally,
  pollTotalVotes,
  pollTotals,
  pollVoteAffordance,
  pollVoteCount,
  pollVoteDisplayState,
  pollVoteErrorKey,
  pollVoteErrorMessage,
  pollVoteFailure,
  pollVoteHint,
  pollVotersByOption,
  pollVotersForOption,
  pollVoterLabel,
  pollVoterListForOption,
  pollVoterSummary,
  pollVotesCountLabel,
  pollVotesLabel,
  pollVotesLinkLabel,
  rollbackPollVote,
  sameBallot,
  selectedOptionIds,
  selectedPollOptions,
  validatePollDraft,
  validatePollOptions,
  voterNamesForOption,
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

  it("omits expiry for native WhatsApp polls even when a stale value is set", () => {
    const context = {
      source: "whatsapp" as const,
      capabilities: FALLBACK_CAPABILITIES.whatsapp,
      native: true,
    };
    const result = validatePollDraft(
      {
        question: "Pick",
        options: ["Park", "Cafe"],
        multiple: false,
        anonymous: false,
        expiresAt: "2026-05-01T12:00",
      },
      NOW,
      context,
    );
    expect(pollDraftSupportsExpiry(context)).toBe(false);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.expires_at).toBeUndefined();
      expect("expires_at" in result.request).toBe(false);
    }
  });

  it("keeps expiry for local WhatsApp polls and supported native sources", () => {
    const local = validatePollDraft(
      {
        question: "Pick",
        options: ["Park", "Cafe"],
        multiple: false,
        anonymous: false,
        expiresAt: "2026-06-02T12:00",
      },
      NOW,
      {
        source: "whatsapp",
        capabilities: FALLBACK_CAPABILITIES.whatsapp,
        native: false,
      },
    );
    expect(local.ok).toBe(true);
    if (local.ok) expect(local.request.expires_at).toMatch(/^2026-06-0[12]T/);
    for (const source of ["telegram", "discord", "instagram"] as const) {
      expect(
        pollDraftSupportsExpiry({
          source,
          capabilities: FALLBACK_CAPABILITIES[source],
          native: true,
        }),
        source,
      ).toBe(true);
    }
    // Matrix native polls have no expiry on the wire.
    expect(
      pollDraftSupportsExpiry({
        source: "matrix",
        capabilities: FALLBACK_CAPABILITIES.matrix,
        native: true,
      }),
    ).toBe(false);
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

  it("keeps mixed id and name-only voters with the same display name", () => {
    const value = poll({
      native: true,
      voters: [{ id: "1@s.whatsapp.net", name: "Ada", options: ["a"] }],
      votes: [
        {
          option_id: "a",
          voter_id: "",
          voter_name: "Ada",
          at: NOW.toISOString(),
        },
        {
          option_id: "a",
          voter_id: "",
          voter_name: "Ada",
          at: NOW.toISOString(),
        },
      ],
    });
    expect(voterNamesForOption(value, "a")).toEqual(["Ada", "Ada"]);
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

describe("poll payload normalization", () => {
  it("normalizes title/question aliases, string options and aliases from bridges", () => {
    const parsed = normalizePoll({
      id: "p1",
      title: "Pick lunch",
      options: ["Pizza", { id: "b", title: "Soup" }, { id: "c", label: "Salad" }, null, { id: "empty", text: "" }],
      multiple: 1,
      anonymous: true,
      expiresAt: "2026-06-02T12:00:00Z",
      closed: true,
      native: true,
      counts_partial: true,
      votes: [
        { optionId: "option-1", voterId: "u1", voterName: "Ada", at: "2026-06-01T10:00:00Z" },
        { option_id: "b", voter_id: "u2" },
      ],
      voters: [
        { voter_id: "u1", voter_name: "Ada", options: ["option-1", "gone"] },
        { id: "u2", options: ["b"] },
        null,
      ],
      totals: { "option-1": 2, b: "bad", c: 1 },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe("p1");
    expect(parsed?.question).toBe("Pick lunch");
    expect(parsed?.options).toEqual([
      { id: "option-1", text: "Pizza" },
      { id: "b", text: "Soup" },
      { id: "c", text: "Salad" },
    ]);
    expect(parsed?.multiple).toBe(true);
    expect(parsed?.anonymous).toBe(true);
    expect(parsed?.expires_at).toBe("2026-06-02T12:00:00Z");
    expect(parsed?.closed).toBe(true);
    expect(parsed?.native).toBe(true);
    expect(parsed?.counts_partial).toBe(true);
    expect(parsed?.votes).toEqual([
      {
        option_id: "option-1",
        voter_id: "u1",
        voter_name: "Ada",
        at: "2026-06-01T10:00:00Z",
      },
      {
        option_id: "b",
        voter_id: "u2",
        voter_name: null,
        at: expect.any(String),
      },
    ]);
    expect(parsed?.voters).toEqual([
      { id: "u1", name: "Ada", options: ["option-1"] },
      { id: "u2", name: undefined, options: ["b"] },
    ]);
    expect(parsed?.totals).toEqual([
      { option_id: "option-1", count: 2 },
      { option_id: "b", count: 0 },
      { option_id: "c", count: 1 },
    ]);
  });

  it("normalizes totals list entries and fills missing totals with zeroes", () => {
    const withList = normalizePoll({
      question: "Q",
      options: [{ id: "a", text: "A" }, { id: "b", text: "B" }],
      totals: [{ optionId: "a", count: 4 }, { option_id: "b", count: 1 }],
    });
    expect(withList?.totals).toEqual([
      { option_id: "a", count: 4 },
      { option_id: "b", count: 1 },
    ]);
    const missing = normalizePoll({
      question: "Q",
      options: [{ id: "a", text: "A" }, { id: "b", text: "B" }],
    });
    expect(missing?.totals).toEqual([
      { option_id: "a", count: 0 },
      { option_id: "b", count: 0 },
    ]);
    expect(missing?.votes).toEqual([]);
    expect(missing?.voters).toEqual([]);
    expect(missing?.expires_at).toBeNull();
    expect(missing?.closed).toBe(false);
    expect(missing?.native).toBe(false);
  });

  it("rejects payloads with no usable question or options", () => {
    expect(normalizePoll(null)).toBeNull();
    expect(normalizePoll("poll")).toBeNull();
    expect(normalizePoll([])).toBeNull();
    expect(normalizePoll({ question: "", options: ["Yes", "No"] })).toBeNull();
    expect(normalizePoll({ question: "Q", options: [] })).toBeNull();
    expect(normalizePoll({ question: "Q", options: [null, {}] })).toBeNull();
  });

  it("reads bare and wrapped poll responses", () => {
    expect(pollFromResponse(poll())?.id).toBe("poll-1");
    expect(
      pollFromResponse({ message: { id: "m1" }, poll: poll({ id: "p2" }) })?.id,
    ).toBe("p2");
    expect(pollFromResponse({ id: "m1", chat_id: "c1" })).toBeNull();
    expect(pollFromResponse(null)).toBeNull();
  });
});

describe("poll ballot selection", () => {
  it("uses a round radio for single choice and a square checkbox for multiple", () => {
    expect(pollChoiceShape(poll())).toBe("circle");
    expect(pollChoiceShape(poll({ multiple: true }))).toBe("square");
    expect(pollMaxSelections(poll())).toBe(1);
    expect(pollMaxSelections(poll({ multiple: true }))).toBe(2);
  });

  it("moves a single-choice vote and clears it on a second tap", () => {
    expect(nextPollBallot(poll(), [], "a")).toEqual(["a"]);
    expect(nextPollBallot(poll(), ["a"], "b")).toEqual(["b"]);
    expect(nextPollBallot(poll(), ["b"], "b")).toEqual([]);
    expect(nextPollBallot(poll(), ["a"], "missing")).toEqual(["a"]);
  });

  it("toggles multi-choice options and enforces the option cap", () => {
    const multiple = poll({ multiple: true });
    expect(nextPollBallot(multiple, [], "a")).toEqual(["a"]);
    expect(nextPollBallot(multiple, ["a"], "b")).toEqual(["a", "b"]);
    expect(nextPollBallot(multiple, ["a", "b"], "a")).toEqual(["b"]);
    expect(nextPollBallot(multiple, ["a", "a"], "a")).toEqual([]);
    // A stale/duplicate current ballot is cleaned and never exceeds options.
    expect(nextPollBallot(multiple, ["a", "a", "b"], "b")).toEqual(["a"]);
    expect(nextPollBallot(multiple, ["a"], "zzz")).toEqual(["a"]);
  });

  it("sends the full new ballot, blocks while pending and skips no-op taps", () => {
    const multiple = poll({ multiple: true });
    expect(ballotToSend(multiple, ["a"], "b", false)).toEqual(["a", "b"]);
    expect(ballotToSend(poll(), ["a"], "a", false)).toEqual([]);
    expect(ballotToSend(poll(), ["a"], "b", true)).toBeNull();
    expect(ballotToSend(poll(), [], "missing", false)).toBeNull();
    expect(sameBallot(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameBallot(["a"], ["a", "b"])).toBe(false);
    expect(sameBallot([], [])).toBe(true);
  });
});

describe("poll tallies, percentages and labels", () => {
  it("computes mobile-style totals and local vote preference", () => {
    const local = poll({
      votes: [
        { option_id: "a", voter_id: "u1", at: NOW.toISOString() },
        { option_id: "b", voter_id: "u2", at: NOW.toISOString() },
      ],
      totals: [
        { option_id: "a", count: 9 },
        { option_id: "b", count: 0 },
      ],
    });
    expect(pollTotals(local)).toEqual([
      { option_id: "a", count: 1 },
      { option_id: "b", count: 1 },
    ]);
    expect(pollOptionPercentages(local)).toEqual({ a: 50, b: 50 });

    const native = poll({
      native: true,
      votes: [{ option_id: "a", voter_id: "me", at: NOW.toISOString() }],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 3 },
      ],
    });
    expect(mergePollTotals(native)).toEqual([
      { option_id: "a", count: 5 },
      { option_id: "b", count: 3 },
    ]);
    expect(pollVoteCount(native)).toBe(8);
    expect(pollOptionCounts(native)).toEqual({ a: 5, b: 3 });
  });

  it("fills a zero native total from the local ballot but never double counts", () => {
    const partial = poll({
      native: true,
      counts_partial: true,
      votes: [{ option_id: "a", voter_id: "me", at: NOW.toISOString() }],
      totals: [
        { option_id: "a", count: 0 },
        { option_id: "b", count: 2 },
      ],
    });
    const tally = pollTally(partial);
    expect(tally).toEqual({
      counts: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 2 },
      ],
      total: 3,
      partial: true,
      known: true,
    });
    expect(pollFooter(partial, tally, NOW)).toBe("3 votes · partial");
    expect(pollVotesLabel(tally)).toBe("3 votes · partial");
    expect(pollVotesLinkLabel(tally)).toBe("3 votes · partial ›");
  });

  it("treats an unflagged zero as known and a blind partial tally as unknown", () => {
    const empty = poll({ native: true });
    expect(pollTally(empty)).toMatchObject({ total: 0, partial: false, known: true });
    expect(pollVotesCountLabel(pollTally(empty))).toBe("0 votes");
    expect(pollCountLabel(0, pollTally(empty))).toBe("0");

    const blind = poll({ native: true, counts_partial: true });
    const hidden = pollTally(blind);
    expect(hidden.known).toBe(false);
    expect(pollVotesCountLabel(hidden)).toBe("No votes seen on this device");
    expect(pollVotesLinkLabel(hidden)).toBe("No votes seen on this device ›");
    expect(pollCountLabel(0, hidden)).toBe("–");
    expect(pollFooter(blind, hidden, NOW)).toBe("No votes seen on this device");
  });

  it("labels singular votes and percentages defensively", () => {
    const one = poll({ totals: [{ option_id: "a", count: 1 }] });
    expect(pollVotesLinkLabel(pollTally(one))).toBe("1 vote ›");
    expect(pollPercent(1, 3)).toBe(33);
    expect(pollPercent(0, 0)).toBe(0);
    expect(pollPercent(Number.NaN, 3)).toBe(0);
  });

  it("formats prompt, expiry and footer state copy", () => {
    expect(pollPrompt(poll())).toBe("Select one option");
    expect(pollPrompt(poll({ multiple: true }))).toBe("Select one or more");
    expect(pollPrompt(poll({ anonymous: true }))).toBe(
      "Select one option · anonymous",
    );
    expect(pollExpiryLabel(poll(), NOW)).toBe("No expiry");
    expect(pollExpiryText(poll(), NOW)).toBe("");
    const closing = poll({
      expires_at: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
    });
    expect(pollExpiryLabel(closing, NOW)).toBe("Closes in 30 min");
    expect(pollFooter(closing, pollTally(closing), NOW)).toBe(
      "0 votes · Closes in 30 min",
    );
    const threeHours = poll({
      expires_at: new Date(NOW.getTime() + 3 * 60 * 60_000).toISOString(),
    });
    expect(pollExpiryLabel(threeHours, NOW)).toBe("Closes in 3 h");
    const days = poll({
      expires_at: new Date(NOW.getTime() + 3 * 24 * 60 * 60_000).toISOString(),
    });
    expect(pollExpiryLabel(days, NOW)).toMatch(/^Closes \d+ [A-Za-z]+$/);
    expect(pollExpiryLabel(poll({ closed: true }), NOW)).toBe("Closed");
    const expired = poll({ expires_at: new Date(NOW.getTime() - 1_000).toISOString() });
    expect(pollExpired(expired, NOW)).toBe(true);
    expect(isPollExpired(expired, NOW.getTime())).toBe(true);
    expect(isPollClosed(expired, NOW)).toBe(true);
    expect(pollIsOpen(expired, NOW)).toBe(false);
    expect(pollExpiryLabel(expired, NOW)).toBe("Expired");
    expect(pollIsOpen(poll(), NOW.getTime())).toBe(true);
  });
});

describe("source-aware poll lifecycle", () => {
  const wa = FALLBACK_CAPABILITIES.whatsapp;
  const past = new Date(NOW.getTime() - 60_000).toISOString();

  it("ignores stale closed and expiry flags on WhatsApp native polls", () => {
    const stale = poll({ native: true, closed: true, expires_at: past });
    expect(isPollClosed(stale, NOW, "whatsapp", wa)).toBe(false);
    expect(isPollExpired(stale, NOW, "whatsapp", wa)).toBe(false);
    expect(pollIsOpen(stale, NOW, "whatsapp", wa)).toBe(true);
    expect(canVoteInPoll(stale, wa, "whatsapp", { now: NOW })).toBe(true);
    expect(pollVoteDisplayState(stale, {
      canVote: true,
      voted: false,
      now: NOW,
      source: "whatsapp",
      capabilities: wa,
    })).toBe("open");
    expect(pollExpiryText(stale, NOW, "whatsapp", wa)).toBe("");
    expect(pollExpiryLabel(stale, NOW, "whatsapp", wa)).toBe("No expiry");
    expect(pollFooter(stale, pollTally(stale), NOW, "whatsapp", wa)).toBe("0 votes");
    expect(pollStatusLabel(stale, NOW, "whatsapp", wa)).toBe("Native poll");
    expect(pollVoteHint(stale, "whatsapp", NOW, wa)).not.toMatch(/closed|expired/i);
    expect(canClosePoll(stale, wa, true, NOW, "whatsapp")).toBe(false);
  });

  it("respects provider closed and expiry on Instagram", () => {
    const ig = { ...FALLBACK_CAPABILITIES.instagram, native_polls: true };
    const closed = poll({ native: true, closed: true });
    expect(isPollClosed(closed, NOW, "instagram", ig)).toBe(true);
    expect(pollStatusLabel(closed, NOW, "instagram", ig)).toBe("Closed");
    expect(pollExpiryText(closed, NOW, "instagram", ig)).toBe("Closed");
    expect(canVoteInPoll(closed, ig, "instagram", {
      now: NOW,
      accountBacked: true,
    })).toBe(false);
    expect(canClosePoll(closed, ig, true, NOW, "instagram")).toBe(false);
    const expired = poll({ native: true, expires_at: past });
    expect(isPollExpired(expired, NOW, "instagram", ig)).toBe(true);
    expect(isPollClosed(expired, NOW, "instagram", ig)).toBe(true);
    expect(pollStatusLabel(expired, NOW, "instagram", ig)).toBe("Expired");
  });

  it("respects Discord finalisation and expiry but offers no early close", () => {
    const discord = FALLBACK_CAPABILITIES.discord;
    const finalized = poll({ native: true, closed: true });
    expect(isPollClosed(finalized, NOW, "discord", discord)).toBe(true);
    expect(pollStatusLabel(finalized, NOW, "discord", discord)).toBe("Closed");
    const expired = poll({ native: true, expires_at: past });
    expect(isPollExpired(expired, NOW, "discord", discord)).toBe(true);
    expect(isPollClosed(expired, NOW, "discord", discord)).toBe(true);
    expect(canClosePoll(poll({ native: true }), discord, true, NOW, "discord")).toBe(false);
  });

  it("offers native close only where the bridge supports it", () => {
    const telegram = FALLBACK_CAPABILITIES.telegram;
    expect(canClosePoll(poll({ native: true }), telegram, true, NOW, "telegram")).toBe(true);
    expect(
      canClosePoll(
        poll({ native: true }),
        { ...telegram, native_poll_create: false },
        true,
        NOW,
        "telegram",
      ),
    ).toBe(false);
    expect(isPollClosed(poll({ native: true, closed: true }), NOW, "telegram", telegram)).toBe(true);
    expect(isPollClosed(poll({ native: true, expires_at: past }), NOW, "telegram", telegram)).toBe(true);

    const matrix = FALLBACK_CAPABILITIES.matrix;
    expect(canClosePoll(poll({ native: true }), matrix, true, NOW, "matrix")).toBe(true);
    expect(isPollClosed(poll({ native: true, closed: true }), NOW, "matrix", matrix)).toBe(true);
    // Matrix native polls have no server expiry.
    const matrixStale = poll({ native: true, expires_at: past });
    expect(isPollExpired(matrixStale, NOW, "matrix", matrix)).toBe(false);
    expect(isPollClosed(matrixStale, NOW, "matrix", matrix)).toBe(false);

    const slack = FALLBACK_CAPABILITIES.slack;
    expect(canClosePoll(poll({ native: true }), slack, true, NOW, "slack")).toBe(false);
    expect(
      canClosePoll(
        poll({ native: true }),
        { ...slack, native_polls: true },
        true,
        NOW,
        "slack",
      ),
    ).toBe(true);
  });
});

describe("poll affordance and capability helpers", () => {
  const wa = FALLBACK_CAPABILITIES.whatsapp;
  const telegram = FALLBACK_CAPABILITIES.telegram;

  it("reports vote, settled and read-only affordances from mobile rules", () => {
    expect(pollVoteAffordance(poll(), telegram, "u1", "telegram", NOW)).toBe("vote");
    const voted = poll({
      votes: [{ option_id: "a", voter_id: "u1", at: NOW.toISOString() }],
    });
    expect(pollVoteAffordance(voted, telegram, "u1", "telegram", NOW)).toBe(
      "settled",
    );
    expect(pollVoteAffordance(voted, telegram, "u2", "telegram", NOW)).toBe("vote");
    expect(
      pollVoteAffordance(poll({ closed: true }), telegram, "u1", "telegram", NOW),
    ).toBe("read_only");
    expect(
      pollVoteAffordance(poll({ native: true }), wa, "u1", "whatsapp", NOW),
    ).toBe("vote");
    expect(
      pollVoteAffordance(poll({ native: true }), telegram, "u1", "telegram", NOW),
    ).toBe("read_only");
    const ig = { ...FALLBACK_CAPABILITIES.instagram, native_polls: true };
    expect(
      pollVoteAffordance(poll({ native: true }), ig, "u1", "instagram", NOW, true),
    ).toBe("vote");
    expect(
      pollVoteAffordance(poll({ native: true }), ig, "u1", "instagram", NOW),
    ).toBe("read_only");
  });

  it("keeps settled polls changeable and close only local owned polls", () => {
    const pollWithVote = poll({
      votes: [{ option_id: "a", voter_id: "u1", at: NOW.toISOString() }],
    });
    expect(canCastPollVote(pollWithVote, telegram, "u1", "telegram", NOW)).toBe(true);
    expect(
      canVoteInPoll(pollWithVote, telegram, "telegram", NOW.getTime()),
    ).toBe(true);
    expect(
      canVoteInPoll(poll({ closed: true }), telegram, "telegram", NOW.getTime()),
    ).toBe(false);

    expect(canClosePoll(poll(), wa, true, NOW)).toBe(true);
    expect(canClosePoll(poll(), wa, false, NOW)).toBe(false);
    expect(canClosePoll(poll({ native: true }), wa, true, NOW)).toBe(false);
    expect(canClosePoll(poll({ closed: true }), wa, true, NOW)).toBe(false);
    expect(
      canClosePoll(poll(), { ...wa, local_polls: false }, true, NOW),
    ).toBe(false);
  });

  it("gives settled/read-only hints only when appropriate", () => {
    expect(pollHint(poll(), "vote", NOW)).toBeNull();
    expect(pollHint(poll(), "settled", NOW)).toBe("You voted");
    expect(pollHint(poll({ closed: true }), "read_only", NOW)).toBeNull();
    expect(pollHint(poll({ native: true }), "read_only", NOW)).toBe("Results only");
    expect(pollStatusLabel(poll({ native: true }), NOW)).toBe("Native poll");
    expect(pollStatusLabel(poll({ native: true, closed: true }), NOW)).toBe("Closed");
    expect(pollStatusLabel(poll({ expires_at: new Date(NOW.getTime() - 1).toISOString() }), NOW)).toBe("Expired");
  });
});

describe("poll voters, directory, avatars and option rows", () => {
  it("normalizes directories from lookups, maps, records and contact arrays", () => {
    const lookup = normalizePollDirectory({
      nameFor: (id: string) => (id === "u1" ? "  Ada  " : id === "empty" ? "   " : null),
    });
    expect(lookup?.nameFor("u1")).toBe("Ada");
    expect(lookup?.nameFor("empty")).toBeNull();
    expect(lookup?.nameFor("nobody")).toBeNull();

    const fromMap = normalizePollDirectory(new Map([["u1", "Ada"], ["u2", null]]));
    expect(fromMap?.nameFor("u1")).toBe("Ada");
    expect(fromMap?.nameFor("u2")).toBeNull();

    const fromRecord = normalizePollDirectory({ u1: "Ada", u2: { name: "Grace" } });
    expect(fromRecord?.nameFor("u1")).toBe("Ada");
    expect(fromRecord?.nameFor("u2")).toBe("Grace");

    const fromArray = normalizePollDirectory([
      { id: "u1", display_name: "Ada" },
      { user_id: "u2", nickname: "Grace" },
      { id: "", name: "Ignored" },
    ]);
    expect(fromArray?.nameFor("u1")).toBe("Ada");
    expect(fromArray?.nameFor("u2")).toBe("Grace");

    const nested = normalizePollDirectory({
      contacts: [{ id: "u1", name: "Ada" }],
      participants: [{ remote_id: "u2", title: "Grace" }],
    });
    expect(nested?.nameFor("u1")).toBe("Ada");
    expect(nested?.nameFor("u2")).toBe("Grace");
    expect(normalizePollDirectory(null)).toBeNull();
    expect(pollDirectoryName({ u1: "Ada" }, "u1")).toBe("Ada");
    expect(pollDirectoryName(null, "u1")).toBeNull();
  });

  it("keeps PollNameLookup compatibility with component poll-voters types", () => {
    const lookup = normalizePollDirectory({ u1: "Ada" });
    expect(lookup).not.toBeNull();
    if (lookup) {
      const compatible: import("@/components/poll-voters").PollNameLookup = lookup;
      expect(compatible.nameFor("u1")).toBe("Ada");
    }
  });

  it("lists native voters or falls back to deduplicated local votes", () => {
    const native = poll({
      native: true,
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", options: ["b"] },
        { id: "u3", name: "Cy", options: ["a"] },
      ],
      votes: [{ option_id: "a", voter_id: "local", voter_name: "Me", at: NOW.toISOString() }],
    });
    expect(pollVoterListForOption(native, "a")).toEqual([
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u3", name: "Cy", options: ["a"] },
    ]);
    const local = poll({
      votes: [
        { option_id: "a", voter_id: "u1", voter_name: "  ", at: NOW.toISOString() },
        { option_id: "a", voter_id: "u1", voter_name: "Ada", at: NOW.toISOString() },
        { option_id: "a", voter_id: "u2", at: NOW.toISOString() },
        { option_id: "b", voter_id: "u3", voter_name: "Cy", at: NOW.toISOString() },
      ],
    });
    expect(pollVoterListForOption(local, "a")).toEqual([
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", name: undefined, options: ["a"] },
    ]);
  });

  it("merges native and local voters by option with directory names", () => {
    const value = poll({
      options: [
        { id: "a", text: "Park" },
        { id: "b", text: "Cafe" },
      ],
      voters: [
        { id: "u1", name: "Ada", options: ["a", "b"] },
        { id: "u2", options: ["a"] },
      ],
      votes: [
        { option_id: "a", voter_id: "u1", voter_name: "Ada local", at: NOW.toISOString() },
        { option_id: "a", voter_id: "", voter_name: "  Grace  ", at: NOW.toISOString() },
        { option_id: "a", voter_id: "", voter_name: "grace", at: NOW.toISOString() },
        { option_id: "a", voter_id: "u3", voter_name: "  ", at: NOW.toISOString() },
      ],
    });
    const lookup = { u2: "Bea" };
    const byOption = pollVotersByOption(value, lookup);
    expect(byOption.a).toEqual([
      { key: "id:u1", id: "u1", name: "Ada" },
      { key: "id:u2", id: "u2", name: "Bea" },
      { key: "name:grace", id: "", name: "Grace" },
      { key: "id:u3", id: "u3", name: null },
    ]);
    expect(byOption.b).toEqual([{ key: "id:u1", id: "u1", name: "Ada" }]);
    expect(pollKnownVoterCount(byOption)).toBe(4);

    const anonymous = poll({
      anonymous: true,
      native: true,
      totals: [{ option_id: "a", count: 3 }],
    });
    expect(pollVotersByOption(anonymous).a).toEqual([]);
    expect(pollKnownVoterCount(pollVotersByOption(anonymous))).toBe(0);
  });

  it("stacks distinct avatars with overflow and never shows raw ids", () => {
    const voters = [
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", options: ["a"] },
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u3", name: "Cy", options: ["a"] },
      { id: "u4", name: "Dee", options: ["a"] },
    ];
    const lookup = { u2: "Bea" };
    const stack = pollAvatarStack(voters, "Unknown voter", 3, lookup);
    expect(stack).toEqual({
      avatars: [
        { id: "u1", label: "Ada" },
        { id: "u2", label: "Bea" },
        { id: "u3", label: "Cy" },
      ],
      overflow: 1,
      total: 4,
    });
    const nameless = pollAvatarStack(
      [{ id: "1234567890@s.whatsapp.net", options: ["a"] }],
      "Unknown voter",
    );
    expect(nameless.avatars).toEqual([
      { id: "1234567890@s.whatsapp.net", label: "Unknown voter" },
    ]);
    expect(pollAvatarStack([], "Unknown voter", Number.NaN)).toEqual({
      avatars: [],
      overflow: 0,
      total: 0,
    });
    expect(pollVoterLabel({ id: "u1", name: "  ", options: ["a"] }, "Unknown voter")).toBe(
      "Unknown voter",
    );
  });

  it("summarizes voters inline and collapses unnamed falls", () => {
    const voters = [
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", options: ["a"] },
      { id: "u3", name: "Cy", options: ["a"] },
      { id: "u4", name: "Dee", options: ["a"] },
      { id: "u5", name: "Eve", options: ["a"] },
    ];
    expect(pollVoterSummary(voters, "Unknown voter")).toEqual({
      labels: ["Ada", "Cy", "Dee", "Eve"],
      extra: 1,
    });
    expect(
      pollVoterSummary(
        [
          { id: "u1", options: ["a"] },
          { id: "u2", options: ["a"] },
          { id: "u3", options: ["a"] },
        ],
        "Unknown voter",
      ),
    ).toEqual({ labels: ["Unknown voter ×3"], extra: 0 });
    expect(
      pollVoterSummary(
        [
          { id: "u1", name: "Ada", options: ["a"] },
          { id: "u2", name: "Ada", options: ["a"] },
        ],
        "Unknown voter",
      ),
    ).toEqual({ labels: ["Ada"], extra: 1 });
  });

  it("builds option rows with bare counts, dashes and avatar stacks", () => {
    const value = poll({
      native: true,
      counts_partial: true,
      totals: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 0 },
      ],
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", name: "Bea", options: ["a"] },
        { id: "u3", name: "Cy", options: ["a"] },
        { id: "u4", name: "Dee", options: ["a"] },
        { id: "u5", name: "Eve", options: ["b"] },
      ],
    });
    const rows = pollOptionRows(value, pollTally(value), ["b"], "Unknown voter");
    expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
    expect(rows.map((row) => row.countLabel)).toEqual(["1", "0"]);
    expect(rows.map((row) => row.checked)).toEqual([false, true]);
    expect(rows[0]?.avatars).toHaveLength(3);
    expect(rows[0]?.avatarOverflow).toBe(1);
    expect(rows[0]?.voterTotal).toBe(4);
    expect(JSON.stringify(rows)).not.toContain("%");

    const unknown = poll({
      native: true,
      counts_partial: true,
      totals: [
        { option_id: "a", count: 0 },
        { option_id: "b", count: 0 },
      ],
    });
    expect(
      pollOptionRows(unknown, pollTally(unknown), [], "Unknown voter").map(
        (row) => row.countLabel,
      ),
    ).toEqual(["–", "–"]);
  });
});

describe("poll draft error keys", () => {
  it("maps every validator message to an existing i18n key", () => {
    expect(pollDraftErrorKey("Write a question.")).toBe("poll.errorQuestionRequired");
    expect(pollDraftErrorKey("Keep the question under 500 characters.")).toBe(
      "poll.errorQuestionTooLong",
    );
    expect(pollDraftErrorKey("Add at least two options.")).toBe(
      "poll.errorMinOptions",
    );
    expect(pollDraftErrorKey("A poll can have at most ten options.")).toBe(
      "poll.errorMaxOptions",
    );
    expect(pollDraftErrorKey("Each option needs different text.")).toBe(
      "poll.errorDuplicateOptions",
    );
    expect(pollDraftErrorKey("Keep this option under 200 characters.")).toBe(
      "poll.errorOptionTooLong",
    );
    expect(pollDraftErrorKey("Write text for this option.")).toBe(
      "poll.errorMinOptions",
    );
    expect(pollDraftErrorKey("That expiry date is not valid.")).toBe(
      "pollComposer.closesHint",
    );
    expect(pollDraftErrorKey("The expiry must be in the future.")).toBe(
      "pollComposer.closesHint",
    );
    expect(pollDraftErrorKey("some unknown message")).toBeNull();
    expect(pollDraftErrorKey(null)).toBeNull();
  });
});

describe("poll composer options validation", () => {
  it("trims and accepts valid options", () => {
    expect(validatePollOptions(["  Park ", "Cafe"])).toEqual({
      ok: true,
      options: ["Park", "Cafe"],
    });
  });

  it("rejects empty, duplicate, too-long and out-of-range options", () => {
    const empty = validatePollOptions(["Park", "   "]);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors["option-1"]).toMatch(/text/i);

    const duplicate = validatePollOptions([" Park ", "park"]);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.errors["option-1"]).toMatch(/different/i);

    const tooFew = validatePollOptions(["Only"]);
    expect(tooFew.ok).toBe(false);
    if (!tooFew.ok) expect(tooFew.errors.options).toMatch(/at least/i);

    const tooMany = validatePollOptions(
      Array.from({ length: MAX_POLL_OPTIONS + 1 }, (_, index) => `Option ${index}`),
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.errors.options).toMatch(/at most/i);

    const tooLong = validatePollOptions([
      "A".repeat(MAX_POLL_OPTION + 1),
      "B",
    ]);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.errors["option-0"]).toMatch(/under/i);
  });

  it("reports an invalid expiry string separately from option errors", () => {
    const result = validatePollDraft(
      {
        question: "Pick",
        options: ["Park", "Cafe"],
        multiple: false,
        anonymous: false,
        expiresAt: "not-a-date",
      },
      NOW,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.expiresAt).toMatch(/not valid/i);
  });
});

describe("optimistic poll updates", () => {
  const me = { id: "me", name: "Ada" };

  it("applies, moves and retracts a single-choice ballot and updates totals", () => {
    const base = poll({ votes: [] });
    const voted = applyPollVote(base, ["a"], me, NOW.toISOString());
    expect(selectedPollOptions(voted, "me")).toEqual(["a"]);
    expect(voted.totals).toEqual([
      { option_id: "a", count: 1 },
      { option_id: "b", count: 0 },
    ]);
    expect(voted.votes?.[0]).toEqual({
      option_id: "a",
      voter_id: "me",
      voter_name: "Ada",
      at: NOW.toISOString(),
    });

    const moved = applyPollVote(voted, ["b", "a"], me, NOW.toISOString());
    expect(selectedPollOptions(moved, "me")).toEqual(["b"]);
    expect(moved.totals).toEqual([
      { option_id: "a", count: 0 },
      { option_id: "b", count: 1 },
    ]);

    const retracted = applyPollVote(moved, [], me, NOW.toISOString());
    expect(selectedPollOptions(retracted, "me")).toEqual([]);
    expect(retracted.totals).toEqual([
      { option_id: "a", count: 0 },
      { option_id: "b", count: 0 },
    ]);
  });

  it("dedupes multi-choice options, ignores unknown ids and keeps other voters", () => {
    const base = poll({
      multiple: true,
      votes: [
        { option_id: "a", voter_id: "other", voter_name: "Grace", at: NOW.toISOString() },
      ],
    });
    const updated = applyPollVote(
      base,
      ["a", "a", "b", "gone"],
      { id: "me", name: null },
      NOW.toISOString(),
    );
    expect(selectedPollOptions(updated, "me")).toEqual(["a", "b"]);
    expect(selectedPollOptions(updated, "other")).toEqual(["a"]);
    expect(updated.votes?.find((vote) => vote.voter_id === "me")?.voter_name).toBeNull();
    expect(updated.totals).toEqual([
      { option_id: "a", count: 2 },
      { option_id: "b", count: 1 },
    ]);
  });

  it("merges a partial native update monotonically and preserves the local ballot", () => {
    const current = poll({
      native: true,
      votes: [{ option_id: "a", voter_id: "me", at: NOW.toISOString() }],
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", options: ["b"] },
      ],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 4 },
      ],
    });
    const partial = poll({
      native: true,
      anonymous: true,
      counts_partial: true,
      voters: [
        { id: "u3", options: ["a"] },
        { id: "u1", name: "  ", options: ["b"] },
      ],
      totals: [
        { option_id: "a", count: 2 },
        { option_id: "b", count: 1 },
      ],
    });
    const merged = mergePollUpdate(current, partial);
    expect(merged.totals?.map((total) => total.count)).toEqual([5, 4]);
    expect(merged.counts_partial).toBe(true);
    expect(merged.anonymous).toBe(true);
    expect(merged.votes).toEqual(current.votes);
    expect(merged.voters?.map((voter) => voter.id)).toEqual(["u1", "u2", "u3"]);
    expect(merged.voters?.find((voter) => voter.id === "u1")).toEqual({
      id: "u1",
      name: "Ada",
      options: ["b"],
    });
  });

  it("accepts a complete snapshot that lowers counts and keeps known names", () => {
    const current = poll({
      native: true,
      votes: [{ option_id: "a", voter_id: "me", at: NOW.toISOString() }],
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", name: "Bea", options: ["b"] },
      ],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 4 },
      ],
    });
    const complete = poll({
      native: true,
      voters: [{ id: "u1", options: ["a"] }],
      totals: [
        { option_id: "a", count: 1 },
        { option_id: "b", count: 0 },
      ],
    });
    const lowered = mergePollUpdate(current, complete);
    expect(lowered.totals?.map((total) => total.count)).toEqual([1, 0]);
    expect(lowered.counts_partial).toBe(false);
    expect(lowered.voters).toEqual([{ id: "u1", name: "Ada", options: ["a"] }]);
    expect(lowered.votes).toEqual(current.votes);

    // A complete positive snapshot without a voter list keeps existing names.
    const blindNames = poll({
      native: true,
      voters: [],
      totals: [
        { option_id: "a", count: 2 },
        { option_id: "b", count: 0 },
      ],
    });
    expect(mergePollUpdate(current, blindNames).voters).toEqual(current.voters);

    // A blind partial update keeps counts and voters too.
    const blindPartial = poll({
      native: true,
      counts_partial: true,
      voters: [],
      totals: [
        { option_id: "a", count: 0 },
        { option_id: "b", count: 0 },
      ],
    });
    const mergedBlind = mergePollUpdate(current, blindPartial);
    expect(mergedBlind.totals?.map((total) => total.count)).toEqual([5, 4]);
    expect(mergedBlind.voters).toEqual(current.voters);
    expect(mergedBlind.counts_partial).toBe(true);

    const local = poll({ votes: [] });
    expect(mergePollUpdate(current, local)).toBe(local);
  });

  it("rolls back rejected ballots and maps safe error copy", () => {
    const previous = ["a"];
    const failure = pollVoteFailure(
      previous,
      { status: 410, code: "http_error" },
      "whatsapp",
    );
    expect(failure.selected).toEqual(["a"]);
    expect(failure.error).toBe("This poll is closed.");
    previous.push("b");
    expect(failure.selected).toEqual(["a"]);

    expect(
      pollVoteErrorMessage({ status: 409, code: "unsupported_capability" }),
    ).toBe("Voting isn't available for this chat.");
    expect(
      pollVoteErrorMessage({ status: 409, code: "poll_secret_unavailable" }),
    ).toBe("WhatsApp didn't share this poll's secret, so it can't be voted from here.");
    expect(pollVoteErrorMessage({ status: 409, code: "already_voted" })).toBe(
      "You have already voted in this poll.",
    );
    expect(pollVoteErrorMessage({ status: 400, code: "bad_request" })).toBe(
      "That choice isn't valid for this poll.",
    );
    expect(
      pollVoteErrorMessage({ status: 502, code: "bridge_unavailable" }, "instagram"),
    ).toBe("The connection to this source is down. Try again in a moment.");
    expect(
      pollVoteErrorMessage({ status: 502, code: "http_error" }, "whatsapp"),
    ).toBe("The WhatsApp connection is down. Try again in a moment.");
    expect(pollVoteErrorMessage({ status: 502, code: "bridge_unavailable" })).toBe(
      "The WhatsApp connection is down. Try again in a moment.",
    );
    expect(pollVoteErrorMessage({ status: 401, code: "http_error" })).toBe(
      "Your session has ended. Sign in again.",
    );
    expect(pollVoteErrorMessage({ status: 423, code: "vault_locked" })).toBe(
      "The vault is locked. Unlock to continue.",
    );
    expect(pollVoteErrorMessage({ status: 409, code: "account_not_found" })).toBe(
      "That account is no longer on this server.",
    );
    expect(pollVoteErrorMessage({ status: 0, code: "timeout" })).toBe(
      "The server did not answer in time.",
    );
    expect(pollVoteErrorMessage({ status: 0, code: "network_error" })).toBe(
      "You're offline. Try again when you're connected.",
    );
    expect(pollVoteErrorMessage({ status: 500, code: "internal_error" })).toBe(
      "Your vote was not saved.",
    );
    // Non-ApiError raw text is never echoed; only known-safe API copy maps.
    expect(pollVoteErrorMessage(new Error("Offline now"))).toBe(
      "Your vote was not saved.",
    );
    expect(pollVoteErrorMessage(new Error("This poll is closed."))).toBe(
      "This poll is closed.",
    );
    expect(pollVoteErrorMessage("boom")).toBe("Your vote was not saved.");
    expect(pollVoteErrorMessage(new Error("stack trace: /srv/secret"))).toBe(
      "Your vote was not saved.",
    );
    expect(pollVoteErrorKey({ status: 410, code: "gone" })).toBe(
      "err.votePollClosed",
    );
    expect(
      pollVoteErrorKey({ status: 502, code: "bridge_unavailable" }, "instagram"),
    ).toBe("err.voteBridgeDownOther");
    expect(pollVoteErrorKey(new Error("raw sidecar text"))).toBe("err.voteNotSaved");

    const original = poll();
    expect(rollbackPollVote(original, null)).toBe(original);
    expect(rollbackPollVote(original, undefined)).toBe(original);
    const fresh = poll({ totals: [{ option_id: "a", count: 3 }] });
    expect(rollbackPollVote(original, fresh)).toBe(fresh);
  });
});

describe("PollCard settled ballot UI", () => {
  it("keeps a past ballot editable while the poll is open", () => {
    const message = {
      id: "message-1",
      chat_id: "chat-1",
      sender_id: "u1",
      direction: "incoming",
      kind: "poll",
      text: null,
      media: null,
      timestamp: NOW.toISOString(),
      edited_at: null,
      deleted: false,
      deleted_at: null,
      deleted_reason: null,
      view_once: false,
      viewed_at: null,
      reply_to: null,
      reactions: [],
      status: "sent",
      raw_metadata: null,
    } as Message;
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(PollCard, {
          poll: poll({
            votes: [
              { option_id: "a", voter_id: "u1", at: NOW.toISOString() },
            ],
          }),
          message,
          source: "telegram",
          capabilities: FALLBACK_CAPABILITIES.telegram,
          currentUserId: "u1",
          canClose: false,
          onVote: async () => undefined,
          onClosePoll: async () => undefined,
        }),
      }),
    );
    expect(html).not.toContain("second vote is not accepted");
    expect(html).toContain("You voted");
    const fieldset = html.match(/<fieldset[^>]*>/)?.[0] ?? "";
    expect(fieldset).not.toContain("disabled");
  });

  it("shows a stale-closed native WhatsApp poll as open and votable", () => {
    const message = {
      id: "message-2",
      chat_id: "chat-1",
      sender_id: "u1",
      direction: "outgoing",
      kind: "poll",
      text: null,
      media: null,
      timestamp: NOW.toISOString(),
      edited_at: null,
      deleted: false,
      deleted_at: null,
      deleted_reason: null,
      view_once: false,
      viewed_at: null,
      reply_to: null,
      reactions: [],
      status: "sent",
      raw_metadata: null,
    } as Message;
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(PollCard, {
          poll: poll({
            native: true,
            closed: true,
            expires_at: new Date(NOW.getTime() - 60_000).toISOString(),
          }),
          message,
          source: "whatsapp",
          capabilities: FALLBACK_CAPABILITIES.whatsapp,
          currentUserId: "u1",
          canClose: true,
          onVote: async () => undefined,
          onClosePoll: async () => undefined,
        }),
      }),
    );
    expect(html).toContain("Native poll");
    expect(html).not.toContain("Voting is closed.");
    expect(html).not.toContain("Expired");
    expect(html).not.toContain("Closes ");
    expect(html).not.toContain("Close poll");
    const fieldset = html.match(/<fieldset[^>]*>/)?.[0] ?? "";
    expect(fieldset).not.toContain("disabled");
  });

  it("shows a provider-closed Instagram native poll as closed", () => {
    const message = {
      id: "message-3",
      chat_id: "chat-1",
      sender_id: "u1",
      direction: "outgoing",
      kind: "poll",
      text: null,
      media: null,
      timestamp: NOW.toISOString(),
      edited_at: null,
      deleted: false,
      deleted_at: null,
      deleted_reason: null,
      view_once: false,
      viewed_at: null,
      reply_to: null,
      reactions: [],
      status: "sent",
      raw_metadata: null,
    } as Message;
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(PollCard, {
          poll: poll({ native: true, closed: true }),
          message,
          source: "instagram",
          capabilities: { ...FALLBACK_CAPABILITIES.instagram, native_polls: true },
          currentUserId: "u1",
          accountBacked: true,
          canClose: true,
          onVote: async () => undefined,
          onClosePoll: async () => undefined,
        }),
      }),
    );
    expect(html).toContain("Closed");
    expect(html).toContain("Voting is closed.");
    const fieldset = html.match(/<fieldset[^>]*>/)?.[0] ?? "";
    expect(fieldset).toContain("disabled");
  });
});
