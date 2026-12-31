//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { SOURCE_META } from "./beta";
import {
  pollAvatarStack,
  pollCardState,
  pollChoiceShape,
  pollCountLabel,
  pollExpiryText,
  pollFooter,
  pollHint,
  pollOptionRows,
  pollPrompt,
  pollTally,
  pollVoteAffordance,
  pollVoterLabel,
  pollVoterSummary,
  pollVotesCountLabel,
  pollVotesLabel,
  pollVotesLinkLabel,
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
    expect(pollFooter(poll(), pollTally(poll()))).toBe("0 votes");
    const seven = poll({ totals: [{ option_id: "a", count: 7 }] });
    expect(pollFooter(seven, pollTally(seven))).toBe("7 votes");
    const one = poll({ totals: [{ option_id: "a", count: 1 }] });
    expect(pollFooter(one, pollTally(one))).toBe("1 vote");
  });

  it("drops the expiry line when the poll never expires", () => {
    const three = poll({ totals: [{ option_id: "a", count: 3 }] });
    expect(pollFooter(three, pollTally(three))).toBe("3 votes");
  });

  it("appends the closing time and the closed state", () => {
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    const closes = new Date(now + 3 * 60 * 60 * 1000).toISOString();
    const seven = poll({
      expires_at: closes,
      totals: [{ option_id: "a", count: 7 }],
    });
    expect(pollFooter(seven, pollTally(seven), now)).toBe("7 votes · Closes in 3 h");
    const closed = poll({
      expires_at: closes,
      closed: true,
      totals: [{ option_id: "a", count: 7 }],
    });
    expect(pollFooter(closed, pollTally(closed), now)).toBe("7 votes · Closed");
  });

  it("qualifies a partial native tally instead of claiming zero", () => {
    // A native poll whose bridge saw nothing: the count is unknown, not 0.
    const unknown = poll({ native: true, counts_partial: true });
    const hidden = pollTally(unknown);
    expect(hidden.known).toBe(false);
    expect(pollFooter(unknown, hidden)).toBe("No votes seen on this device");
    expect(pollCountLabel(0, hidden)).toBe("–");
    expect(pollFooter(unknown, hidden)).not.toContain("0");

    // Ballots were seen, so the numbers are a lower bound and stay readable.
    const seen = poll({
      native: true,
      counts_partial: true,
      totals: [
        { option_id: "a", count: 7 },
        { option_id: "b", count: 2 },
      ],
    });
    const lower = pollTally(seen);
    expect(lower.known).toBe(true);
    expect(pollFooter(seen, lower)).toBe("9 votes · partial");
    expect(pollCountLabel(7, lower)).toBe("7");

    // The closed/expiry state still comes last.
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    const closes = new Date(now + 3 * 60 * 60 * 1000).toISOString();
    const closing = poll({
      native: true,
      counts_partial: true,
      expires_at: closes,
      totals: [{ option_id: "a", count: 7 }],
    });
    expect(pollFooter(closing, pollTally(closing), now)).toBe(
      "7 votes · partial · Closes in 3 h",
    );

    // A complete tally keeps the confident count, including a real zero.
    const empty = poll({ native: true, counts_partial: false });
    expect(pollTally(empty).known).toBe(true);
    expect(pollFooter(empty, pollTally(empty))).toBe("0 votes");
    expect(pollCountLabel(0, pollTally(empty))).toBe("0");
  });

  it("never calls an unknown tally hidden, whether or not voter names are hidden", () => {
    for (const anonymous of [false, true]) {
      const unknown = poll({ native: true, counts_partial: true, anonymous });
      const tally = pollTally(unknown);
      expect(pollFooter(unknown, tally)).toBe("No votes seen on this device");
      expect(pollFooter(unknown, tally)).not.toMatch(/hidden/i);
      // The anonymity flag stays a separate fact on the prompt line.
      expect(pollPrompt(unknown)).toBe(
        anonymous ? "Select one option · anonymous" : "Select one option",
      );
    }
  });

  it("treats a local zero as a real count", () => {
    const local = poll();
    expect(pollTally(local)).toMatchObject({ known: true, partial: false, total: 0 });
    expect(pollFooter(local, pollTally(local))).toBe("0 votes");
  });

  it("renders the real 5 and 6 tally from the bridge, with a partial marker", () => {
    const nga = poll({
      question: "Nga",
      options: [
        { id: "opt-1", text: "Dopoledne" },
        { id: "opt-2", text: "Odpoledne" },
      ],
      native: true,
      counts_partial: true,
      totals: [
        { option_id: "opt-1", count: 5 },
        { option_id: "opt-2", count: 6 },
      ],
    });
    const tally = pollTally(nga);
    expect(tally.known).toBe(true);
    expect(tally.counts.map((total) => total.count)).toEqual([5, 6]);
    expect(pollCountLabel(5, tally)).toBe("5");
    expect(pollFooter(nga, tally)).toBe("11 votes · partial");
  });

  it("keeps the network tally when this account also voted", () => {
    // The bridge counted 5 and 3; the local ballot is one more view of the
    // same poll, not a replacement for those totals.
    const native = poll({
      native: true,
      votes: MY_VOTE,
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 3 },
      ],
    });
    const tally = pollTally(native);
    expect(tally.total).toBe(8);
    expect(tally.known).toBe(true);
    expect(tally.counts.map((count) => count.count)).toEqual([5, 3]);
    // Every option's total is kept, so a friend's vote shows on its own bar.
    expect(pollCountLabel(3, tally)).toBe("3");
    expect(pollFooter(native, tally)).toBe("8 votes");
  });

  it("merges a local ballot into a network tally that missed it", () => {
    const seen = poll({
      native: true,
      counts_partial: true,
      votes: MY_VOTE,
      totals: [
        { option_id: "a", count: 0 },
        { option_id: "b", count: 2 },
      ],
    });
    const tally = pollTally(seen);
    // The bridge counted nothing on a, so the local ballot fills that zero;
    // b keeps the network count instead of being recomputed from the ballot.
    expect(tally.counts.map((count) => count.count)).toEqual([1, 2]);
    expect(tally.total).toBe(3);
    expect(tally.known).toBe(true);
    expect(pollFooter(seen, tally)).toBe("3 votes · partial");
  });

  it("never turns a partial zero into a confident count, even with a ballot", () => {
    const blind = poll({
      native: true,
      counts_partial: true,
      votes: MY_VOTE,
    });
    const tally = pollTally(blind);
    expect(tally.known).toBe(false);
    expect(pollFooter(blind, tally)).toBe("No votes seen on this device");
    expect(pollCountLabel(tally.counts[0]?.count ?? 0, tally)).toBe("–");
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
    // A native poll whose capabilities cannot cast a ballot.
    expect(
      pollVoteAffordance(
        poll({ native: true }),
        { ...TELEGRAM, native_polls: false },
        "u1",
        "telegram",
      ),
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
    // Instagram user sessions advertise native_polls and can vote with an
    // owning account, even though they cannot create polls.
    const instagram = SOURCE_META.instagram.capabilities;
    expect(
      pollVoteAffordance(
        poll({ native: true }),
        instagram,
        "u1",
        "instagram",
        undefined,
        true,
      ),
    ).toBe("vote");
    // Without an account the server refuses the native vote.
    expect(
      pollVoteAffordance(poll({ native: true }), instagram, "u1", "instagram"),
    ).toBe("read_only");
    // Bot sources advertising native_polls have no vote transport.
    for (const source of ["telegram", "discord", "matrix"] as const) {
      expect(
        pollVoteAffordance(
          poll({ native: true }),
          SOURCE_META[source].capabilities,
          "u1",
          source,
          undefined,
          true,
        ),
      ).toBe("read_only");
    }
  });

  it("keeps a settled ballot tappable, because a vote can move or be taken back", () => {
    expect(
      pollVoteAffordance(
        poll({ native: true, votes: MY_VOTE }),
        WHATSAPP,
        "u1",
        "whatsapp",
      ),
    ).toBe("settled");
    // A stale closed/expired flag on a WhatsApp native poll is ignored, so the
    // settled ballot stays tappable and never flips to results only.
    expect(
      pollVoteAffordance(
        poll({
          native: true,
          votes: MY_VOTE,
          closed: true,
          expires_at: "2026-01-01T11:00:00Z",
        }),
        WHATSAPP,
        "u1",
        "whatsapp",
        Date.parse("2026-01-01T12:00:00Z"),
      ),
    ).toBe("settled");
    // Genuine provider closure still makes Instagram/Discord/Matrix read-only.
    expect(
      pollVoteAffordance(
        poll({ native: true, closed: true, votes: MY_VOTE }),
        SOURCE_META.instagram.capabilities,
        "u1",
        "instagram",
        undefined,
        true,
      ),
    ).toBe("read_only");
    expect(
      pollVoteAffordance(
        poll({ native: true, closed: true, votes: MY_VOTE }),
        SOURCE_META.discord.capabilities,
        "u1",
        "discord",
      ),
    ).toBe("read_only");
    expect(
      pollVoteAffordance(
        poll({ native: true, closed: true, votes: MY_VOTE }),
        SOURCE_META.matrix.capabilities,
        "u1",
        "matrix",
      ),
    ).toBe("read_only");
  });

  it("models the card state source-aware for WhatsApp, IG, Discord and Matrix", () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    const stale = poll({
      native: true,
      closed: true,
      expires_at: new Date(now - 60 * 60 * 1000).toISOString(),
      totals: [{ option_id: "a", count: 7 }],
    });
    // WhatsApp native stale cached state: open, votable, no Close, no footer.
    const wa = pollCardState(
      stale,
      WHATSAPP,
      "u1",
      "whatsapp",
      true,
      now,
    );
    expect(wa).toEqual({
      affordance: "vote",
      acceptingVotes: true,
      canClose: false,
      hint: null,
      expiry: "",
    });
    expect(pollExpiryText(stale, now, "whatsapp", WHATSAPP)).toBe("");
    expect(pollFooter(stale, pollTally(stale), now, "whatsapp", WHATSAPP)).toBe(
      "7 votes",
    );
    // Instagram provider closed: results only, Closed footer, no early Close.
    const igClosed = poll({
      native: true,
      closed: true,
      totals: [{ option_id: "a", count: 7 }],
    });
    const ig = pollCardState(
      igClosed,
      SOURCE_META.instagram.capabilities,
      "u1",
      "instagram",
      true,
      now,
      true,
    );
    expect(ig.affordance).toBe("read_only");
    expect(ig.acceptingVotes).toBe(false);
    expect(ig.canClose).toBe(false);
    expect(ig.expiry).toBe("Closed");
    expect(ig.hint).toBeNull();
    // Discord: finalized is closed, future expiry shows but cannot be closed.
    const discordCaps = SOURCE_META.discord.capabilities;
    const discordClosed = pollCardState(
      igClosed,
      discordCaps,
      "u1",
      "discord",
      true,
      now,
    );
    expect(discordClosed.affordance).toBe("read_only");
    expect(discordClosed.canClose).toBe(false);
    expect(discordClosed.expiry).toBe("Closed");
    const discordExpiring = poll({
      native: true,
      expires_at: new Date(now + 3 * 60 * 60 * 1000).toISOString(),
      totals: [{ option_id: "a", count: 7 }],
    });
    expect(
      pollCardState(
        discordExpiring,
        discordCaps,
        "u1",
        "discord",
        true,
        now,
      ),
    ).toMatchObject({
      affordance: "read_only",
      canClose: false,
      expiry: "Closes in 3 h",
    });
    expect(
      pollFooter(discordExpiring, pollTally(discordExpiring), now, "discord", discordCaps),
    ).toBe("7 votes · Closes in 3 h");
    // Matrix: an author can close an open native poll, and closed is respected.
    const matrixCaps = SOURCE_META.matrix.capabilities;
    const matrixOpen = poll({ native: true });
    const matrix = pollCardState(
      matrixOpen,
      matrixCaps,
      "u1",
      "matrix",
      true,
      now,
    );
    expect(matrix.canClose).toBe(true);
    expect(matrix.affordance).toBe("read_only"); // no vote transport on Matrix
    expect(matrix.hint).toBe("Results only");
    const matrixClosed = pollCardState(
      igClosed,
      matrixCaps,
      "u1",
      "matrix",
      true,
      now,
    );
    expect(matrixClosed.canClose).toBe(false);
    expect(matrixClosed.expiry).toBe("Closed");
    expect(matrixClosed.hint).toBeNull();
  });

  it("labels voters with a fallback instead of dropping the nameless", () => {
    expect(
      pollVoterLabel({ id: "u1", name: " Ada ", options: ["a"] }, "Unknown voter"),
    ).toBe("Ada");
    expect(
      pollVoterLabel({ id: "u1", name: "  ", options: ["a"] }, "Unknown voter"),
    ).toBe("Unknown voter");
    expect(
      pollVoterLabel({ id: "u1", options: ["a"] }, "Unknown voter"),
    ).toBe("Unknown voter");
    // A directory name fills a missing voter name and wins over a push name.
    const lookup = {
      nameFor: (id: string) =>
        id === "u2" ? "Bea" : id === "u3" ? "Cy Contact" : null,
    };
    expect(
      pollVoterLabel({ id: "u2", options: ["a"] }, "Unknown voter", lookup),
    ).toBe("Bea");
    expect(
      pollVoterLabel(
        { id: "u3", name: "Cy Push", options: ["a"] },
        "Unknown voter",
        lookup,
      ),
    ).toBe("Cy Contact");
  });

  it("summarizes voters inline, capping the labels", () => {
    const voters = [
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", options: ["a"] },
      { id: "u3", name: "Cy", options: ["a"] },
      { id: "u4", name: "Dee", options: ["a"] },
      { id: "u5", name: "Eve", options: ["a"] },
    ];
    expect(pollVoterSummary(voters, "Unknown voter")).toEqual({
      // Named voters first; the unnamed one is left to the +1.
      labels: ["Ada", "Cy", "Dee", "Eve"],
      extra: 1,
    });
    expect(pollVoterSummary(voters.slice(0, 2), "Unknown voter")).toEqual({
      labels: ["Ada", "Unknown voter"],
      extra: 0,
    });
    expect(pollVoterSummary([], "Unknown voter")).toEqual({
      labels: [],
      extra: 0,
    });
  });

  it("collapses repeated unnamed voters into one counted fallback", () => {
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
          { id: "u2", options: ["a"] },
          { id: "u3", options: ["a"] },
        ],
        "Unknown voter",
      ),
    ).toEqual({ labels: ["Ada", "Unknown voter ×2"], extra: 0 });
    // A repeated display name is one label, and the duplicate is counted.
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

  it("notes a past vote and explains an open read-only ballot", () => {
    expect(pollHint(poll(), "vote")).toBeNull();
    expect(pollHint(poll(), "settled")).toBe("You voted");
    // Closed/expired already say so in the footer, so no second word.
    expect(pollHint(poll({ closed: true }), "read_only")).toBeNull();
    // Open but not votable here: say it once instead of a dead ballot.
    expect(pollHint(poll({ native: true }), "read_only")).toBe("Results only");
  });
});

describe("poll card display model", () => {
  it("keeps the square checkbox for multi-select and a round radio for single choice", () => {
    expect(pollChoiceShape(poll())).toBe("circle");
    expect(pollChoiceShape(poll({ multiple: true }))).toBe("square");
  });

  it("stacks up to three distinct voters and resolves contact names", () => {
    const voters = [
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u2", options: ["a"] },
      { id: "u1", name: "Ada", options: ["a"] },
      { id: "u3", name: "Cy", options: ["a"] },
      { id: "u4", name: "Dee", options: ["a"] },
    ];
    const lookup = {
      nameFor: (id: string) => (id === "u2" ? "Bea" : null),
    };
    const stack = pollAvatarStack(voters, "Unknown voter", 3, lookup);
    expect(stack.total).toBe(4);
    expect(stack.overflow).toBe(1);
    expect(stack.avatars).toEqual([
      { id: "u1", label: "Ada" },
      { id: "u2", label: "Bea" },
      { id: "u3", label: "Cy" },
    ]);
    // No contact lookup and no server name still never exposes the raw id.
    const nameless = pollAvatarStack(
      [{ id: "1234567890@s.whatsapp.net", options: ["a"] }],
      "Unknown voter",
    );
    expect(nameless.avatars).toEqual([
      { id: "1234567890@s.whatsapp.net", label: "Unknown voter" },
    ]);
    expect(pollAvatarStack([], "Unknown voter")).toEqual({
      avatars: [],
      overflow: 0,
      total: 0,
    });
  });

  it("drops percentages and voter name lines from option rows", () => {
    const p = poll({
      native: true,
      options: [
        { id: "a", text: "Thai" },
        { id: "b", text: "Pizza" },
      ],
      totals: [
        { option_id: "a", count: 5 },
        { option_id: "b", count: 6 },
      ],
      voters: [
        { id: "u1", name: "Ada", options: ["a"] },
        { id: "u2", name: "Bea", options: ["a"] },
        { id: "u3", name: "Cy", options: ["a"] },
        { id: "u4", name: "Dee", options: ["a"] },
        { id: "u5", name: "Eve", options: ["b"] },
      ],
    });
    const rows = pollOptionRows(p, pollTally(p), ["b"], "Unknown voter");
    expect(rows.map((row) => row.text)).toEqual(["Thai", "Pizza"]);
    expect(rows.map((row) => row.countLabel)).toEqual(["5", "6"]);
    expect(rows.map((row) => row.checked)).toEqual([false, true]);
    expect(rows[0]?.avatars).toHaveLength(3);
    expect(rows[0]?.avatarOverflow).toBe(1);
    expect(rows[0]?.voterTotal).toBe(4);
    expect(rows[1]?.avatars).toHaveLength(1);
    expect(rows.map((row) => row.countLabel).join(" ")).not.toContain("%");
    expect(JSON.stringify(rows)).not.toContain("Ada, Bea");
  });

  it("keeps selected, closed and partial states readable in rows and link copy", () => {
    const now = Date.parse("2026-12-13T12:00:00.000Z");
    const closes = new Date(now + 3 * 60 * 60 * 1000).toISOString();
    const partial = poll({
      native: true,
      counts_partial: true,
      expires_at: closes,
      totals: [
        { option_id: "a", count: 7 },
        { option_id: "b", count: 2 },
      ],
      voters: [{ id: "u1", name: "Ada", options: ["a"] }],
    });
    const tally = pollTally(partial);
    expect(pollVotesCountLabel(tally)).toBe("9 votes");
    expect(pollVotesLabel(tally)).toBe("9 votes · partial");
    expect(pollVotesLinkLabel(tally)).toBe("9 votes · partial ›");

    // Selected survives a closed poll so the own ballot stays highlighted.
    const closed = { ...partial, closed: true };
    const rows = pollOptionRows(closed, tally, ["a"], "Unknown voter");
    expect(rows[0]?.checked).toBe(true);
    expect(pollExpiryText(closed, now)).toBe("Closed");
    expect(pollExpiryText(partial, now)).toBe("Closes in 3 h");
    expect(pollExpiryText(poll(), now)).toBe("");

    // Unknown tally renders dashes and a no-votes-seen link instead of 0.
    const unknown = poll({ native: true, counts_partial: true });
    const hidden = pollTally(unknown);
    expect(pollVotesLinkLabel(hidden)).toBe("No votes seen on this device ›");
    expect(
      pollOptionRows(unknown, hidden, [], "Unknown voter").map(
        (row) => row.countLabel,
      ),
    ).toEqual(["–", "–"]);
  });

  it("uses singular and plural localized vote labels in the footer link", () => {
    const one = poll({ totals: [{ option_id: "a", count: 1 }] });
    expect(pollVotesLinkLabel(pollTally(one))).toBe("1 vote ›");
    const twenty = poll({ totals: [{ option_id: "a", count: 20 }] });
    expect(pollVotesLinkLabel(pollTally(twenty))).toBe("20 votes ›");
  });
});
