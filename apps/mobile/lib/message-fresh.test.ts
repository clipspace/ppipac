import { describe, expect, it } from "vitest";

import { FRESH_WINDOW_MS, isFresh } from "./message-fresh";

const NOW = new Date("2026-12-15T10:00:00.000Z").getTime();
const stamp = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

describe("isFresh", () => {
  it("keeps the entrance for a message inside the window", () => {
    expect(isFresh(stamp(0), NOW)).toBe(true);
    expect(isFresh(stamp(-1), NOW)).toBe(true);
    expect(isFresh(stamp(-(FRESH_WINDOW_MS - 1)), NOW)).toBe(true);
  });

  it("drops it at the window edge and beyond", () => {
    expect(isFresh(stamp(-FRESH_WINDOW_MS), NOW)).toBe(false);
    expect(isFresh(stamp(-FRESH_WINDOW_MS - 1), NOW)).toBe(false);
    expect(isFresh(stamp(-60_000), NOW)).toBe(false);
  });

  it("treats a future timestamp as fresh: clock skew must not hide a new message", () => {
    expect(isFresh(stamp(1_500), NOW)).toBe(true);
  });

  it("never animates an unparseable timestamp", () => {
    expect(isFresh("not a date", NOW)).toBe(false);
  });

  it("takes the window as an argument", () => {
    expect(isFresh(stamp(-500), NOW, 400)).toBe(false);
    expect(isFresh(stamp(-500), NOW, 600)).toBe(true);
  });
});
