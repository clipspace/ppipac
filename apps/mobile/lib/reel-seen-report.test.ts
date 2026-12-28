import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createReelSeenReporter,
  SEEN_REPORT_BATCH,
  SEEN_REPORT_DELAY_MS,
} from "./reel-seen-report";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("reel seen reports", () => {
  it("batches ids and reports each reel once, whatever its id form", async () => {
    const send = vi.fn(async () => {});
    const reporter = createReelSeenReporter(send);
    reporter.add("acc", "1");
    reporter.add("acc", "1_9");
    reporter.add("acc", "2");
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SEEN_REPORT_DELAY_MS);
    expect(send.mock.calls).toEqual([["acc", ["1", "2"]]]);
    reporter.add("acc", "2");
    reporter.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("sends a full batch at once and keeps accounts apart", () => {
    const send = vi.fn(async () => {});
    const reporter = createReelSeenReporter(send);
    reporter.add("other", "1");
    for (let id = 1; id <= SEEN_REPORT_BATCH; id += 1) {
      reporter.add("acc", String(id));
    }
    expect(send).toHaveBeenCalledWith("other", ["1"]);
    expect(send).toHaveBeenCalledWith(
      "acc",
      Array.from({ length: SEEN_REPORT_BATCH }, (_, index) => String(index + 1)),
    );
  });

  it("goes quiet when the server or account cannot do it", async () => {
    for (const error of [
      { status: 404, code: "not_found", message: "route not found" },
      { status: 501, code: "unsupported_source", message: "" },
      { status: 422, code: "unsupported_source", message: "" },
    ]) {
      const send = vi.fn(async () => {
        throw error;
      });
      const reporter = createReelSeenReporter(send);
      reporter.add("acc", "1");
      reporter.flush();
      await settle();
      reporter.add("acc", "2");
      reporter.flush();
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it("drops a report that failed for another reason and carries on", async () => {
    const send = vi.fn(async () => {
      throw { status: 502, code: "bridge_unavailable", message: "" };
    });
    const reporter = createReelSeenReporter(send);
    reporter.add("acc", "1");
    reporter.flush();
    await settle();
    reporter.add("acc", "2");
    reporter.flush();
    expect(send.mock.calls).toEqual([["acc", ["1"]], ["acc", ["2"]]]);
  });
});
