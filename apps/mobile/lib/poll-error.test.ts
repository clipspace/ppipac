//Co-created by ai DeepSeek V4.1 Flash 1017
import { ApiError } from "@ppipac/client-core";
import { describe, expect, it } from "vitest";

import { voteErrorMessage } from "./poll-error";

const RAW = "this source does not allow bot voting on native polls";

describe("vote error copy", () => {
  it("maps the server's native-poll refusal instead of printing it", () => {
    const text = voteErrorMessage(
      new ApiError(409, "unsupported_capability", RAW),
    );
    expect(text).toBe("Voting isn't available for this chat.");
    expect(text).not.toContain("bot voting");
  });

  it("names the closed and already-voted conflicts", () => {
    expect(voteErrorMessage(new ApiError(409, "poll_closed", "poll is closed"))).toBe(
      "That poll is closed.",
    );
    expect(
      voteErrorMessage(new ApiError(409, "already_voted", "you have already voted")),
    ).toBe("You have already voted in this poll.");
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
});
