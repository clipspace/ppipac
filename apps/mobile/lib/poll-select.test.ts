//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { ballotToSend, nextPollBallot, sameBallot } from "./poll-select";
import type { Poll } from "./types";

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "poll",
    question: "Where do we eat?",
    options: [
      { id: "a", text: "Thai" },
      { id: "b", text: "Pizza" },
      { id: "c", text: "Sushi" },
    ],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: true,
    votes: [],
    totals: [],
    ...overrides,
  };
}

describe("next ballot", () => {
  it("moves a single-choice vote to the option that was tapped", () => {
    expect(nextPollBallot(poll(), [], "a")).toEqual(["a"]);
    expect(nextPollBallot(poll(), ["a"], "b")).toEqual(["b"]);
  });

  it("takes the vote back when the chosen option is tapped again", () => {
    expect(nextPollBallot(poll(), ["b"], "b")).toEqual([]);
  });

  it("toggles each option of a multi-select poll", () => {
    const multiple = poll({ multiple: true });
    expect(nextPollBallot(multiple, [], "a")).toEqual(["a"]);
    expect(nextPollBallot(multiple, ["a"], "b")).toEqual(["a", "b"]);
    expect(nextPollBallot(multiple, ["a", "b"], "a")).toEqual(["b"]);
    expect(nextPollBallot(multiple, ["a"], "a")).toEqual([]);
  });

  it("ignores an option the poll does not have", () => {
    expect(nextPollBallot(poll(), ["a"], "zzz")).toEqual(["a"]);
  });
});

describe("sending a ballot", () => {
  it("sends the full new selection, never a delta", () => {
    const multiple = poll({ multiple: true });
    expect(ballotToSend(multiple, ["a", "b"], "c", false)).toEqual(["a", "b", "c"]);
    expect(ballotToSend(multiple, ["a"], "b", false)).toEqual(["a", "b"]);
    expect(ballotToSend(poll(), ["b"], "a", false)).toEqual(["a"]);
    // An empty selection is a real request: it retracts the ballot.
    expect(ballotToSend(poll(), ["a"], "a", false)).toEqual([]);
  });

  it("never fires while a request is in flight", () => {
    expect(ballotToSend(poll(), ["a"], "b", true)).toBeNull();
    expect(ballotToSend(poll(), ["a"], "a", true)).toBeNull();
    // Two rapid taps: the first produces one request, the second is refused
    // until it settles, so the two ballots can never cross.
    const first = ballotToSend(poll(), [], "a", false);
    expect(first).toEqual(["a"]);
    expect(ballotToSend(poll(), first ?? [], "b", true)).toBeNull();
  });

  it("does not send a tap that changes nothing", () => {
    expect(ballotToSend(poll(), [], "zzz", false)).toBeNull();
    expect(ballotToSend(poll({ multiple: true }), [], "zzz", false)).toBeNull();
  });

  it("compares ballots without caring about order", () => {
    expect(sameBallot(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameBallot(["a"], ["a", "b"])).toBe(false);
    expect(sameBallot([], [])).toBe(true);
  });
});
