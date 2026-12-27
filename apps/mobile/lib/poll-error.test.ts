//Co-created by ai DeepSeek V4.1 Flash 1017
import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import { pollVoteFailure, rollbackPollVote, voteErrorMessage } from "./poll-error";
import type { Poll } from "./types";

const RAW = "this source does not allow bot voting on native polls";

describe("vote error copy", () => {
  it("maps the server's native-poll refusal instead of printing it", () => {
    const text = voteErrorMessage(
      new ApiError(409, "unsupported_capability", RAW),
    );
    expect(text).toBe("Voting isn't available for this chat.");
    expect(text).not.toContain("bot voting");
  });

  it("explains a poll whose message secret WhatsApp never shared", () => {
    const text = voteErrorMessage(
      new ApiError(409, "poll_secret_unavailable", "WhatsApp did not share this poll's message secret"),
    );
    expect(text).toBe(
      "WhatsApp didn't share this poll's secret, so it can't be voted from here.",
    );
  });

  it("names the closed and already-voted conflicts", () => {
    expect(voteErrorMessage(new ApiError(409, "poll_closed", "poll is closed"))).toBe(
      "This poll is closed.",
    );
    expect(
      voteErrorMessage(new ApiError(409, "already_voted", "you have already voted")),
    ).toBe("You have already voted in this poll.");
  });

  it("explains a 410 as a closed poll, with or without the gone code", () => {
    // The bridge aged the poll out (poll_too_old) or WhatsApp refused it; the
    // server answers 410 `gone`, whose message is never printed verbatim.
    expect(
      voteErrorMessage(new ApiError(410, "gone", "the WhatsApp poll is no longer available")),
    ).toBe("This poll is closed.");
    expect(voteErrorMessage(new ApiError(410, "http_error", "gone"))).toBe(
      "This poll is closed.",
    );
  });

  it("uses source-neutral bridge copy for non-WhatsApp polls", () => {
    expect(
      voteErrorMessage(
        new ApiError(502, "bridge_unavailable", "connect ECONNREFUSED"),
        "instagram",
      ),
    ).toBe("The connection to this source is down. Try again in a moment.");
    expect(
      voteErrorMessage(
        new ApiError(502, "http_error", "bad gateway"),
        "whatsapp",
      ),
    ).toBe("The WhatsApp connection is down. Try again in a moment.");
  });

  it("explains an invalid choice and a reachable-but-down bridge", () => {
    expect(
      voteErrorMessage(new ApiError(400, "bad_request", "unknown option id")),
    ).toBe("That choice isn't valid for this poll.");
    expect(
      voteErrorMessage(new ApiError(502, "bridge_unavailable", "connect ECONNREFUSED")),
    ).toBe("The WhatsApp connection is down. Try again in a moment.");
    expect(
      voteErrorMessage(new ApiError(502, "http_error", "bad gateway")),
    ).toBe("The WhatsApp connection is down. Try again in a moment.");
  });

  it("keeps server text out of the fallback too", () => {
    const unknown = new ApiError(500, "internal_error", RAW);
    const text = voteErrorMessage(unknown);
    expect(text).toBe("Your vote was not saved.");
    expect(text).not.toContain(RAW);
    expect(voteErrorMessage(new ApiError(400, "some_new_code", RAW))).toBe(
      "Your vote was not saved.",
    );
  });

  it("keeps an offline notice the app itself raised", () => {
    expect(voteErrorMessage(new ApiError(0, "network_error", "failed to fetch"))).toBe(
      "You're offline. Try again when you're connected.",
    );
    expect(voteErrorMessage(new Error("You're offline. Try again when you're connected."))).toBe(
      "You're offline. Try again when you're connected.",
    );
  });

  it("rolls a rejected ballot back to the selection before the tap", () => {
    const previous = ["b"];
    const closed = pollVoteFailure(previous, new ApiError(410, "gone", "poll gone"));
    expect(closed.selected).toEqual(["b"]);
    expect(closed.error).toBe("This poll is closed.");

    // A multi-select ballot is restored whole, not emptied.
    const multi = pollVoteFailure(["a", "c"], new ApiError(500, "internal_error", "x"));
    expect(multi.selected).toEqual(["a", "c"]);
    expect(multi.error).toBe("Your vote was not saved.");

    // The caller's array is copied: a later render cannot mutate the rollback.
    previous.push("a");
    expect(closed.selected).toEqual(["b"]);
  });
});

describe("cache rollback after a rejected vote", () => {
  const poll: Poll = {
    id: "p1",
    question: "Lunch?",
    options: [{ id: "a", text: "A" }],
    multiple: false,
    anonymous: false,
    expires_at: null,
    closed: false,
    native: false,
    votes: [],
    totals: [],
  };

  it("restores the pre-vote poll when the refresh also fails", () => {
    // Offline: api.poll() rejected, so there is no fresh copy. The refused
    // optimistic ballot must still be replaced by the original poll.
    expect(rollbackPollVote(poll, null)).toBe(poll);
    expect(rollbackPollVote(poll, undefined)).toBe(poll);
  });

  it("prefers the fresh server poll when one arrived", () => {
    const fresh: Poll = { ...poll, totals: [{ option_id: "a", count: 3 }] };
    expect(rollbackPollVote(poll, fresh)).toBe(fresh);
  });
});
