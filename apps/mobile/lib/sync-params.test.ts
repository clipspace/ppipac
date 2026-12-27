import { describe, expect, it } from "vitest";

import {
  BOOTSTRAP_CHAT_LIMIT,
  bootstrapQuery,
  SYNC_MESSAGE_BUDGET,
  SYNC_MAX_PAGES,
  SYNC_PAGE_LIMIT,
  syncQuery,
} from "./sync-params";

describe("sync query builders", () => {
  it("asks bootstrap for inbox essentials only", () => {
    expect(bootstrapQuery()).toEqual({
      chat_limit: BOOTSTRAP_CHAT_LIMIT,
      compact: 1,
    });
    expect(BOOTSTRAP_CHAT_LIMIT).toBeLessThan(500);
  });

  it("asks sync for a bounded compact page", () => {
    expect(syncQuery("2026-12-20T10:00:00.000Z")).toEqual({
      since: "2026-12-20T10:00:00.000Z",
      limit: SYNC_PAGE_LIMIT,
      compact: 1,
    });
    expect(SYNC_PAGE_LIMIT).toBeLessThan(500);
    // Even with 200-row server pages a sync burst keeps the old 2500-row cap.
    expect(SYNC_MESSAGE_BUDGET).toBe(2_500);
    expect(SYNC_PAGE_LIMIT * SYNC_MAX_PAGES).toBeGreaterThanOrEqual(
      SYNC_MESSAGE_BUDGET,
    );
  });
});
