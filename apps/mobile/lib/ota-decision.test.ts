import { describe, expect, it } from "vitest";

import { decideJsUpdate } from "./ota-decision";

describe("decideJsUpdate", () => {
  it("does not download a bundle that is already pending", () => {
    expect(decideJsUpdate({ pending: true, available: true })).toBe("already-pending");
    expect(decideJsUpdate({ pending: true, available: false })).toBe("already-pending");
  });

  it("downloads when a new bundle is available and nothing is pending", () => {
    expect(decideJsUpdate({ pending: false, available: true })).toBe("download");
  });

  it("does nothing when the app is up to date", () => {
    expect(decideJsUpdate({ pending: false, available: false })).toBe("none");
  });
});
