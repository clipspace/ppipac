//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { SOURCE_META } from "./beta";
import {
  pollFooter,
  pollHint,
  pollPrompt,
  pollVoteAffordance,
} from "./poll-text";
import type { Poll } from "./types";

const TELEGRAM = SOURCE_META.telegram.capabilities;
const WHATSAPP = SOURCE_META.whatsapp.capabilities;
const MY_VOTE = [
  { option_id: "a", voter_id: "u1", voter_name: "Ada", at: "2026-01-01T10:00:00Z" },
];

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "poll",
    question: "Where do we eat?",
    options: [
      { id: "a", text: "Thai" },
      { id: "b", text: "Pizza" },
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

describe("poll copy", () => {
  it("asks for one choice, or several only when the poll allows it", () => {
    expect(pollPrompt(poll())).toBe("Select one option");
    expect(pollPrompt(poll({ multiple: true }))).toBe("Select one or more");
  });

  it("marks an anonymous poll without a second line", () => {
    expect(pollPrompt(poll({ anonymous: true }))).toBe("Select one option · anonymous");
    expect(pollPrompt(poll({ multiple: true, anonymous: true }))).toBe(
      "Select one or more · anonymous",
    );
  });

  it("counts votes and agrees in the singular", () => {
    expect(pollFooter(poll(), 0)).toBe("0 votes");
    expect(pollFooter(poll(), 7)).toBe("7 votes");
    expect(pollFooter(poll(), 1)).toBe("1 vote");
  });

  it("drops the expiry line when the poll never expires", () => {
    expect(pollFooter(poll({ expires_at: null }), 3)).toBe("3 votes");
  });

  it("appends the closing time and the closed state", () => {
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    const closes = new Date(now + 3 * 60 * 60 * 1000).toISOString();
    expect(pollFooter(poll({ expires_at: closes }), 7, now)).toBe("7 votes · Closes in 3 h");
    expect(pollFooter(poll({ expires_at: closes, closed: true }), 7, now)).toBe(
      "7 votes · Closed",
    );
  });

  it("qualifies a partial native tally instead of claiming zero", () => {
    const partial = poll({ native: true, counts_partial: true });
    expect(pollFooter(partial, 0)).toBe("No votes seen · partial");
    expect(pollFooter(partial, 7)).toBe("7 votes · partial");
    expect(pollFooter(partial, 1)).toBe("1 vote · partial");
    // The closed/expiry state still comes last.
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    const closes = new Date(now + 3 * 60 * 60 * 1000).toISOString();
    expect(
      pollFooter(poll({ native: true, counts_partial: true, expires_at: closes }), 7, now),
    ).toBe("7 votes · partial · Closes in 3 h");
    // A complete tally keeps the confident count.
    expect(pollFooter(poll({ native: true, counts_partial: false }), 0)).toBe("0 votes");
  });

  it("settles the ballot after this account voted", () => {
    expect(pollVoteAffordance(poll({ votes: MY_VOTE }), TELEGRAM, "u1", "telegram")).toBe(
      "settled",
    );
    // Another account's vote leaves this ballot open.
    expect(
      pollVoteAffordance(poll({ votes: MY_VOTE }), TELEGRAM, "u2", "telegram"),
    ).toBe("vote");
  });

  it("offers results only when nobody can vote any more", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect(
      pollVoteAffordance(poll({ closed: true }), TELEGRAM, "u1", "telegram"),
    ).toBe("read_only");
    // A closed poll where this account voted is results, not a settled ballot.
    expect(
      pollVoteAffordance(
        poll({ closed: true, votes: MY_VOTE }),
        TELEGRAM,
        "u1",
        "telegram",
      ),
    ).toBe("read_only");
    expect(
      pollVoteAffordance(
        poll({ expires_at: "2026-12-13T11:00:00Z" }),
        TELEGRAM,
        "u1",
        "telegram",
        now,
      ),
    ).toBe("read_only");
    // A native poll whose bridge cannot cast a ballot.
    expect(
      pollVoteAffordance(poll({ native: true }), TELEGRAM, "u1", "telegram"),
    ).toBe("read_only");
    // A local ballot without the capability.
    expect(
      pollVoteAffordance(
        poll(),
        { ...TELEGRAM, local_polls: false },
        "u1",
        "telegram",
      ),
    ).toBe("read_only");
  });

  it("offers taps while the poll is open and this account has not voted", () => {
    expect(pollVoteAffordance(poll(), TELEGRAM, "u1", "telegram")).toBe("vote");
    expect(pollVoteAffordance(poll({ native: true }), WHATSAPP, "u1", "whatsapp")).toBe(
      "vote",
    );
  });

  it("notes a past vote and explains an open read-only ballot", () => {
    expect(pollHint(poll(), "vote")).toBeNull();
    expect(pollHint(poll(), "settled")).toBe("You voted");
    // Closed/expired already say so in the footer, so no second word.
    expect(pollHint(poll({ closed: true }), "read_only")).toBeNull();
    // Open but not votable here: say it once instead of a dead ballot.
    expect(pollHint(poll({ native: true }), "read_only")).toBe("Results only");
  });
});
