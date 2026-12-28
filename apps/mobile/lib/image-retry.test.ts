import { describe, expect, it } from "vitest";

import {
  IMAGE_RETRY_DELAYS_MS,
  imageRetryDelay,
  imageRetryFailed,
  imageRetryResume,
  imageRetryStart,
} from "./image-retry";

describe("image retry", () => {
  it("tries again a bounded number of times, then settles on the fallback", () => {
    let state = imageRetryStart("a");
    for (const delay of IMAGE_RETRY_DELAYS_MS) {
      state = imageRetryFailed(state, "a");
      expect(state.status).toBe("waiting");
      expect(imageRetryDelay(state)).toBe(delay);
      state = imageRetryResume(state, "a");
      expect(state.status).toBe("showing");
    }
    state = imageRetryFailed(state, "a");
    expect(state.status).toBe("failed");
    expect(imageRetryDelay(state)).toBeNull();
    expect(imageRetryResume(state, "a")).toBe(state);
  });

  it("starts over for a refreshed URL", () => {
    let state = imageRetryStart("old");
    for (let index = 0; index < 5; index += 1) {
      state = imageRetryResume(imageRetryFailed(state, "old"), "old");
    }
    expect(state.status).toBe("failed");
    expect(imageRetryFailed(state, "new")).toEqual({
      uri: "new",
      failures: 1,
      status: "waiting",
    });
  });

  it("counts a duplicate error event once and ignores a missing URL", () => {
    const failed = imageRetryFailed(imageRetryStart("a"), "a");
    expect(imageRetryFailed(failed, "a")).toBe(failed);
    expect(imageRetryFailed(imageRetryStart(null), null).failures).toBe(0);
  });

  it("does not resume a wait that belongs to another URL", () => {
    const failed = imageRetryFailed(imageRetryStart("a"), "a");
    expect(imageRetryResume(failed, "b")).toBe(failed);
  });
});
