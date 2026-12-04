import { describe, expect, it } from "vitest";

import { ApiError, errorKindForStatus } from "@/lib/api";
import { buildWebSocketUrl, reconnectDelay } from "@/lib/ws";

describe("api error mapping", () => {
  it("maps contract statuses to kinds", () => {
    expect(errorKindForStatus(401)).toBe("unauthorized");
    expect(errorKindForStatus(410)).toBe("gone");
    expect(errorKindForStatus(423)).toBe("locked");
    expect(errorKindForStatus(502)).toBe("bridge_unavailable");
    expect(errorKindForStatus(0)).toBe("server_unreachable");
    expect(errorKindForStatus(418)).toBe("unknown");
  });

  it("produces honest display copy", () => {
    expect(new ApiError(423, "locked", "locked").displayMessage).toBe(
      "The vault is locked. Unlock to continue.",
    );
    expect(new ApiError(410, "gone", "gone").displayMessage).toBe(
      "This view-once media has already been opened.",
    );
    expect(new ApiError(502, "bad_gateway", "down").displayMessage).toBe(
      "The bridge for this source is not reachable.",
    );
    expect(new ApiError(501, "not_implemented", "down").displayMessage).toBe(
      "This server does not support that action yet.",
    );
    expect(
      new ApiError(409, "unsupported_capability", "no").displayMessage,
    ).toBe("This source does not support that action.");
    expect(new ApiError(0, "server_unreachable", "down").displayMessage).toBe(
      "The server cannot be reached. Check that it is running.",
    );
  });
});

describe("websocket helpers", () => {
  it("builds an encoded token query from the api origin", () => {
    const url = new URL(buildWebSocketUrl("token with spaces"));
    expect(url.protocol).toBe("ws:");
    expect(url.pathname).toBe("/api/v1/ws");
    expect(url.searchParams.get("token")).toBe("token with spaces");
  });

  it("backs off exponentially with a cap", () => {
    expect(reconnectDelay(1)).toBeGreaterThanOrEqual(1_000);
    expect(reconnectDelay(1)).toBeLessThan(1_600);
    expect(reconnectDelay(8)).toBeLessThanOrEqual(30_500);
  });
});
