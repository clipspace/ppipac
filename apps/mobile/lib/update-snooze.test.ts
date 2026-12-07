import { describe, expect, it } from "vitest";

import {
  SNOOZE_MS,
  isSnoozed,
  parseSnooze,
  snoozeRecord,
} from "./update-snooze";

const NOW = 1_800_000_000_000;

describe("parseSnooze", () => {
  it("reads a record written by snoozeRecord", () => {
    expect(parseSnooze(snoozeRecord(22, NOW))).toEqual({ code: 22, at: NOW });
  });

  it("ignores anything it did not write", () => {
    expect(parseSnooze(null)).toBeNull();
    expect(parseSnooze("")).toBeNull();
    expect(parseSnooze("not json")).toBeNull();
    expect(parseSnooze('"22"')).toBeNull();
    expect(parseSnooze('{"code":22}')).toBeNull();
    expect(parseSnooze('{"code":"22","at":1}')).toBeNull();
    expect(parseSnooze(`{"code":22,"at":${Number.NaN}}`)).toBeNull();
  });
});

describe("isSnoozed", () => {
  it("hides a postponed build inside the window", () => {
    expect(isSnoozed(snoozeRecord(22, NOW), 22, NOW)).toBe(true);
    expect(isSnoozed(snoozeRecord(22, NOW), 22, NOW + SNOOZE_MS - 1)).toBe(true);
  });

  it("asks again once the window expires", () => {
    expect(isSnoozed(snoozeRecord(22, NOW), 22, NOW + SNOOZE_MS)).toBe(false);
  });

  it("offers a newer build immediately", () => {
    expect(isSnoozed(snoozeRecord(22, NOW), 23, NOW + 1000)).toBe(false);
  });

  it("treats a corrupt marker as not snoozed", () => {
    expect(isSnoozed("garbage", 22, NOW)).toBe(false);
    expect(isSnoozed(null, 22, NOW)).toBe(false);
  });
});
